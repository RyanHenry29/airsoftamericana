// language: TS, file: apps/api/src/middleware/auth.ts, target: Fastify 5
import type { FastifyInstance, FastifyRequest } from "fastify";
import { SignJWT, jwtVerify } from "jose";
import { unauthorized, forbidden } from "../lib/errors.js";
import { config } from "../config.js";
import { validateSession } from "../services/sessions.js";
import { normalizeRole } from "../lib/rbac.js";
import { cloudflareAccessGuard } from "../lib/cloudflareAccess.js";
import { eq } from "drizzle-orm";
import { schema, type Db } from "../db/index.js";

const secret = new TextEncoder().encode(config.JWT_SECRET);

export interface JwtPayload {
  sub: string;
  role: string;
  type: "access" | "customer";
  /** Issued-at em segundos (NumericDate do JWT), quando presente. */
  iat?: number;
}

function toJwtPayload(payload: unknown): JwtPayload {
  const p = payload as { sub?: string; role?: string; type?: string; iat?: unknown };
  const iat = typeof p.iat === "number" && Number.isFinite(p.iat) ? p.iat : undefined;
  return { sub: p.sub || "", role: p.role || "operator", type: (p.type as any) || "access", ...(iat !== undefined ? { iat } : {}) };
}

/**
 * JWT mantido apenas para clientes (aa_customer). Admin usa sessão em banco.
 *
 * Revogação do cliente: NÃO há lista de revogação para logout (stateless —
 * logout só limpa o cookie; um token copiado segue válido até expirar, 24h).
 * A única revogação é a troca de senha: `customers.password_changed_at`
 * (migration 045, gravado em consumePasswordReset) invalida tokens com
 * `iat` anterior à troca — ver isCustomerTokenRevoked abaixo.
 */
export function signJwt(payload: Omit<JwtPayload, "type" | "iat"> & { type: "access" | "customer" }): Promise<string> {
  return new SignJWT(payload as unknown as Record<string, unknown>)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("24h")
    .sign(secret);
}

export async function verifyJwt(token: string): Promise<JwtPayload> {
  // signJwt emite apenas HS256 (sem issuer/audience): fixa o alg na
  // verificação sem exigir claims que tokens já emitidos não carregam.
  const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
  return toJwtPayload(payload);
}

/**
 * Regra pura da revogação por troca de senha.
 *
 * - `passwordChangedAt` null (cliente nunca redefiniu / linha anterior à
 *   migration 045): nada revogado — tokens antigos seguem válidos.
 * - `iat` em segundos; a comparação trunca `passwordChangedAt` para o
 *   segundo inteiro: um login feito no mesmo segundo do reset NÃO é
 *   revogado por artesania de precisão (iat não carrega fração), e um
 *   token do segundo anterior à troca é.
 * - Sem `iat` e com troca registrada: revogado (não dá para provar que o
 *   token nasceu depois da troca — falha fechada). Tokens emitidos por
 *   signJwt sempre carregam iat.
 */
export function isIssuedBeforePasswordChange(
  iat: number | undefined,
  passwordChangedAt: Date | string | null | undefined,
): boolean {
  if (!passwordChangedAt) return false;
  const changedMs = new Date(passwordChangedAt).getTime();
  if (!Number.isFinite(changedMs)) return false;
  if (iat === undefined || !Number.isFinite(iat)) return true;
  return Math.floor(iat) < Math.floor(changedMs / 1000);
}

/**
 * O JWT do cliente foi revogado por uma troca de senha posterior à sua
 * emissão? Consulta `password_changed_at` do dono do token.
 *
 * Cliente inexistente não é "revogado" por esta função (existência é
 * checada pelos chamadores que já carregam a linha — GET /api/auth/me);
 * aqui só a troca de senha decide. Erro de banco propaga: quem chama
 * trata como token inválido (401/guest), nunca como válido.
 */
export async function isCustomerTokenRevoked(db: Db, payload: JwtPayload): Promise<boolean> {
  if (payload.type !== "customer" || !payload.sub) return false;
  const rows = await db
    .select({ passwordChangedAt: schema.customers.passwordChangedAt })
    .from(schema.customers)
    .where(eq(schema.customers.id, payload.sub))
    .limit(1);
  const row = rows[0];
  if (!row) return false;
  return isIssuedBeforePasswordChange(payload.iat, row.passwordChangedAt);
}

function getCookie(request: FastifyRequest, name: string): string | undefined {
  try {
    const cookies = (request as any).cookies;
    if (cookies && cookies[name]) return String(cookies[name]);
  } catch {}
  return undefined;
}

function dbOf(request: FastifyRequest): Db {
  return (request.server as any).db as Db;
}

/**
 * Auth admin: cookie opaco aa_session → hash SHA-256 → sessão em banco.
 * Valida revogação, expiração absoluta (8h) e ociosa (30 min, rolante).
 * Anexa request.user e request.session.
 */
const MFA_SETUP_ALLOW = new Set([
  "/api/admin/csrf",
  "/api/admin/mfa/status",
  "/api/admin/mfa/totp/setup",
  "/api/admin/mfa/totp/confirm",
  "/api/admin/mfa/webauthn/register/options",
  "/api/admin/mfa/webauthn/register/verify",
]);
const MFA_VERIFY_ALLOW = new Set([
  "/api/admin/csrf",
  "/api/admin/mfa/status",
  "/api/admin/mfa/totp/verify",
  "/api/admin/mfa/recovery/verify",
  "/api/admin/mfa/webauthn/auth/options",
  "/api/admin/mfa/webauthn/auth/verify",
]);

function pathAllowed(allow: Set<string>, url: string): boolean {
  const path = url.split("?")[0] ?? url;
  return allow.has(path);
}

export async function authMiddleware(request: FastifyRequest): Promise<void> {
  // Idempotente: registerAuth (onRequest) e preHandlers de rota podem ambos chamar.
  if ((request as any).user && (request as any).session) return;
  const token = getCookie(request, "aa_session");
  if (!token) throw unauthorized();
  const db = dbOf(request);
  if (!db) throw unauthorized();
  const valid = await validateSession(db, token);
  if (!valid) throw unauthorized("Sessão inválida ou expirada");
  const role = normalizeRole(valid.user.role) ?? valid.user.role;
  (request as any).user = { sub: valid.user.id, role, type: "access", email: valid.user.email, mfaEnabled: valid.user.mfaEnabled };
  (request as any).session = valid.session;

  // B.2: gate server-side — MFA obrigatório.
  const url = request.url;
  if (!valid.user.mfaEnabled) {
    if (!pathAllowed(MFA_SETUP_ALLOW, url)) throw forbidden("MFA_SETUP_REQUIRED");
  } else if (!valid.session.mfaVerifiedAt) {
    if (!pathAllowed(MFA_VERIFY_ALLOW, url)) throw forbidden("MFA_VERIFY_REQUIRED");
  }
}

export function requireRole(...roles: string[]) {
  return async (request: FastifyRequest) => {
    const user = (request as any).user;
    if (!user) throw unauthorized();
    if (!roles.includes(user.role)) throw forbidden("Sem permissão para este papel");
  };
}

export async function customerAuthMiddleware(request: FastifyRequest): Promise<void> {
  const token = getCookie(request, "aa_customer");
  if (!token) return;
  try {
    const payload = await verifyJwt(token);
    if (payload.type !== "customer") return;
    // Revogado por reset de senha posterior ao iat: trata como guest.
    const db = dbOf(request);
    if (db && (await isCustomerTokenRevoked(db, payload))) return;
    (request as any).customer = { id: payload.sub };
  } catch {
    // token inválido = guest
  }
}

export function registerAuth(app: FastifyInstance): void {
  app.addHook("onRequest", async (req, reply) => {
    if (req.url.startsWith("/api/admin")) {
      await cloudflareAccessGuard(req as any, reply);
      if (reply.sent) return;
      await authMiddleware(req as any);
    } else if (req.url.startsWith("/api/auth/me")) {
      await customerAuthMiddleware(req as any);
    }
  });
}
