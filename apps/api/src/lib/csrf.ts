// language: TS, file: apps/api/src/lib/csrf.ts, target: Fastify 5
import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import { forbidden } from "./errors.js";
import { config, type Config } from "../config.js";
import { allowedOrigins } from "./cors-origin.js";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Token CSRF derivado do valor do cookie de sessão.
 *
 * O cookie é o segredo da sessão (256 bits, HttpOnly): o HMAC dele é o token
 * que o painel envia no cabeçalho. A mesma função gera e confere — outra
 * fonte de verdade (id da sessão, por exemplo) produz um token que a guarda
 * não reconhece e derruba toda mutação do painel.
 */
export function csrfTokenFor(sessionToken: string): string {
  return crypto
    .createHmac("sha256", config.JWT_SECRET)
    .update(`csrf:${sessionToken}`)
    .digest("base64url");
}

/** Legado: derivado do id da sessão (mantido para compatibilidade). */
export function csrfTokenForSession(sessionId: string): string {
  return crypto
    .createHmac("sha256", config.JWT_SECRET)
    .update(`csrf:sid:${sessionId}`)
    .digest("base64url");
}

export async function csrfGuard(request: FastifyRequest): Promise<void> {
  if (SAFE.has(request.method)) return;
  if (!request.url.startsWith("/api/admin")) return;
  const cookies = (request as any).cookies;
  const raw = cookies?.aa_session ? String(cookies.aa_session) : "";
  const session = (request as any).session as { id?: string } | undefined;
  // Sem cookie/sessão — a autorização barra a requisição.
  if (!raw && !session?.id) return;
  const header = request.headers["x-csrf-token"];
  const provided = Array.isArray(header) ? header[0] : header;
  if (!provided) throw forbidden("Token CSRF ausente");
  // Aceita token derivado do cookie (raw) ou do id da sessão — ambos vinculados à sessão.
  const candidates: string[] = [];
  if (raw) candidates.push(csrfTokenFor(raw));
  if (session?.id) candidates.push(csrfTokenForSession(session.id));
  const a = Buffer.from(provided);
  const ok = candidates.some((expected) => {
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
  if (!ok) throw forbidden("Token CSRF inválido");
}

/**
 * CSRF do cliente pela Origin (sem token: a loja não tem sessão opaca de
 * servidor para derivar HMAC como o painel).
 *
 * Escopo — só métodos não-seguros:
 *   PUT /api/auth/me · /api/customer/* · /api/cart/* · /api/checkout ·
 *   POST /api/store/products/:slug/reviews|questions
 *
 * Regra: Origin AUSENTE passa (server-to-server, curl, testes — não é
 * requisição de navegador forjada; cookie ambientado só existe no
 * navegador, que sempre manda Origin em POST same-origin e cross-origin).
 * Origin presente e fora das origens permitidas => 403.
 *
 * PETULÂNCIA ZERO para a loja legítima: em dev o browser chama a API via
 * proxy do Next (mesma origem :3000 -> rewrites -> :4000) e manda
 * Origin http://localhost:3000; os componentes legados que chamam
 * :4000 direto mandam a mesma Origin. Ambos entram pela lista
 * (STORE_URL/ADMIN_URL da config + localhost:3000/3001 só fora de
 * produção) e por CORS_ORIGINS quando configurado.
 */
const DEV_CUSTOMER_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:3001",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
];

const REVIEWS_QUESTIONS_RE = /^\/api\/store\/products\/[^/]+\/(?:reviews|questions)\/?$/;

export function isCustomerMutationPath(method: string, url: string): boolean {
  if (SAFE.has(method.toUpperCase())) return false;
  const path = url.split("?")[0] ?? url;
  if (path === "/api/auth/me") return true;
  if (path === "/api/customer" || path.startsWith("/api/customer/")) return true;
  if (path === "/api/cart" || path.startsWith("/api/cart/")) return true;
  if (path === "/api/checkout") return true;
  if (method.toUpperCase() === "POST" && REVIEWS_QUESTIONS_RE.test(path)) return true;
  return false;
}

function normalizeOrigin(value: string): string {
  const trimmed = value.trim();
  try {
    return new URL(trimmed).origin.toLowerCase();
  } catch {
    return trimmed.toLowerCase().replace(/\/+$/, "");
  }
}

/**
 * Origens permitidas para mutações do cliente: STORE_URL/ADMIN_URL da
 * config, CORS_ORIGINS (lista do CORS em lib/cors-origin.ts, lida a cada
 * chamada) e — só fora de produção — localhost:3000/3001 (e 127.0.0.1).
 */
export function customerAllowedOrigins(cfg: Config = config): Set<string> {
  const out = new Set<string>();
  for (const origin of allowedOrigins()) out.add(normalizeOrigin(origin));
  for (const value of [cfg.STORE_URL, cfg.ADMIN_URL]) {
    const normalized = normalizeOrigin(String(value ?? ""));
    if (normalized && normalized !== "null") out.add(normalized);
  }
  if (cfg.NODE_ENV !== "production") {
    for (const origin of DEV_CUSTOMER_ORIGINS) out.add(origin);
  } else {
    for (const origin of DEV_CUSTOMER_ORIGINS) out.delete(origin);
  }
  return out;
}

/** `true` quando a mutação do cliente deve ser recusada (403) pela Origin. */
export function isCustomerOriginRejected(
  method: string,
  url: string,
  origin: string | string[] | undefined | null,
  cfg: Config = config,
): boolean {
  if (!isCustomerMutationPath(method, url)) return false;
  const raw = Array.isArray(origin) ? origin[0] : origin;
  if (!raw || !String(raw).trim()) return false; // sem Origin: não é browser
  return !customerAllowedOrigins(cfg).has(normalizeOrigin(String(raw)));
}

/**
 * Hook Fastify (preHandler). O segundo parâmetro opcional é a config da
 * aplicação — NÃO passe esta função crua ao addHook: o Fastify entrega o
 * `reply` como segundo argumento. Registre com wrapper:
 * `app.addHook("preHandler", (req) => customerOriginGuard(req, cfg))`.
 * A validação de forma abaixo torna até o uso cru seguro.
 */
export async function customerOriginGuard(request: FastifyRequest, cfg?: Config): Promise<void> {
  const candidate = cfg && typeof cfg === "object" && "STORE_URL" in (cfg as Record<string, unknown>) ? cfg : config;
  const header = request.headers["origin"];
  if (isCustomerOriginRejected(request.method, request.url, header, candidate)) {
    throw forbidden("Origem não permitida");
  }
}
