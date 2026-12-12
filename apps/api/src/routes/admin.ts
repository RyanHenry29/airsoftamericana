import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, like, lt, or, sql } from "drizzle-orm";
import { appendProductHistory, canSeeCost } from "../services/product-history.js";
import { createHash, randomUUID } from "node:crypto";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";
import { authMiddleware } from "../middleware/auth.js";
import { authRateLimit } from "../middleware/authRateLimit.js";
import { adminGuard, normalizeRole, type Role } from "../lib/rbac.js";
import { csrfTokenFor, csrfGuard } from "../lib/csrf.js";
import { listActiveSessions, revokeAllUserSessions, revokeSession } from "../services/sessions.js";
import { createInvite, listInvites, revokeInvite } from "../services/invites.js";
import { outboxNotify, roleChangedBody, bulkPriceBody } from "../services/outbox.js";
import { getCommercialSettings } from "../services/settings.js";
import { notifyStoreRevalidate } from "../services/revalidate-store.js";
import { refundPayment, RefundError } from "../services/payments/refund.js";
import { parseImageSize } from "../lib/image-dims.js";
import { transcodeToWebp } from "../lib/image-transcode.js";
import { listAudit } from "../lib/audit.js";
import { validateAndPreview, confirmAndApply } from "../services/catalog-import.js";
import { encryptCredentials, decryptCredentials, clearCredentialFailure, listAdapters, getCredentialFailure } from "../services/payments/types.js";
import { config } from "../config.js";
import { mailConfigured } from "../services/password-reset.js";
import { initAdapters } from "../services/payments/index.js";
import { GenericGatewayConfigSchema } from "../services/payments/gateway-config-schema.js";
import { moderateQuestion } from "../services/questions.js";
import { listChargebacks, getChargebackWithEvidence, updateChargebackStatus, addEvidence, exportEvidencePdf } from "../services/chargebacks.js";
import { transitionOrder, transitionOrderInTx } from "../services/orders.js";
import { getDashboard } from "../services/dashboard.js";
import { canTransition, decodeHtmlEntities, maskCpf, maskPhone, ORDER_TRANSITIONS, type OrderStatus } from "@airsoft/shared";
import { sniffImageMime } from "../services/ai-assistant.js";
import { badRequest } from "../lib/errors.js";
import { bannerCompat, bannerSelectCols } from "../lib/banner-columns.js";
import { uploadRateLimitRule } from "./upload.js";

/** Extrai o userId da sessão anexada pelo authMiddleware. */
function userIdOf(request: FastifyRequest): string {
  const user = (request as any).user as { sub?: string } | undefined;
  if (!user?.sub) throw badRequest("no_user", "Sessão sem usuário.");
  return user.sub;
}

/**
 * Erro de dominio (status/statusCode 4xx numerico + code proprio, ex.:
 * AppError, convites e variante): seguro para expor ao cliente. Qualquer
 * outro (Drizzle/PG) pode vazar SQL/params na message — nesses casos a rota
 * responde 500 generico, sem details, e loga o erro internamente.
 */
function domainError(err: unknown): { status: number; code: string; message: string } | null {
  if (!(err instanceof Error)) return null;
  const e = err as Error & { status?: unknown; statusCode?: unknown; code?: unknown };
  const status = typeof e.status === "number" ? e.status : typeof e.statusCode === "number" ? e.statusCode : null;
  if (status === null || status < 400 || status >= 500) return null;
  if (typeof e.code !== "string" || !e.code) return null;
  return { status, code: e.code, message: e.message };
}

/** Request com o payload do JWT anexado pelo authMiddleware. */
type AdminRequest = FastifyRequest & { user?: { sub?: string; role?: string } };

type BannerInput = {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  ctaLabel?: string;
  imageDesktop?: string | null;
  imageMobile?: string | null;
  imageUploadId?: string | null;
  imageMobileUploadId?: string | null;
  imageAlt?: string | null;
  link?: string | null;
  kind?: string;
  startsAt?: string | null;
  endsAt?: string | null;
  active?: boolean;
  position?: number;
  /** Exibição no palco: 'contain' = arte inteira (padrão), 'cover' = preencher cortando pelo foco. */
  fit?: string;
  focalX?: number;
  focalY?: number;
  imageWidth?: number | null;
  imageHeight?: number | null;
  /** true = a arte já tem texto e botão embutidos (padrão); a loja não sobrepõe título/CTA. */
  textInImage?: boolean;
};

/** Link de banner: só caminho interno (sem // protocol-relative) ou URL https — nada de javascript:/data:. */
function bannerLinkOk(link: string): boolean {
  const internal = link.startsWith("/") && !link.startsWith("//") && !link.startsWith("/\\");
  return internal || link.startsWith("https://") || link.startsWith("http://");
}

/**
 * Texto alternativo é obrigatório sempre que o banner tem imagem: sem alt a
 * loja não tem o que anunciar para leitor de tela nem quebra de imagem.
 * Devolve a mensagem de erro ou null quando está válido.
 */
function bannerAltError(hasImage: boolean, alt: string | null | undefined): string | null {
  if (!hasImage) return null;
  if (!alt || alt.trim().length < 3) {
    return "Texto alternativo é obrigatório: descreva a imagem do banner (mín. 3 caracteres).";
  }
  return null;
}

/** Exibição do banner no palco: modo, foco (0–100) e tamanho real da arte, saneados. */
function normalizeBannerDisplay(body: Partial<BannerInput>) {
  const focal = (v: unknown, dflt: number): number => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : dflt;
  };
  const dim = (v: unknown): number | null => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n > 0 && n <= 5000 ? n : null;
  };
  return {
    fit: body.fit === "cover" ? "cover" : "contain",
    focalX: focal(body.focalX, 50),
    focalY: focal(body.focalY, 50),
    imageWidth: dim(body.imageWidth),
    imageHeight: dim(body.imageHeight),
  };
}

type SectionInput = {
  kind: string;
  title?: string;
  subtitle?: string;
  position?: number;
  active?: boolean;
  config?: Record<string, unknown>;
};

type CategoryInput = {
  name: string;
  slug: string;
  parentId?: string | null;
  description?: string;
  imageUrl?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  ageRestricted?: boolean;
  active?: boolean;
  position?: number;
};

type BrandInput = {
  name: string;
  slug: string;
  logoUrl?: string | null;
  description?: string;
  seoTitle?: string | null;
  seoDescription?: string | null;
  active?: boolean;
  position?: number;
};

/**
 * brands.name e brands.slug são varchar(80) no banco. Sem esta checagem, um
 * slug de 81+ caracteres chega ao Postgres e volta como 22001 (500) — erro de
 * banco exposto como falha de servidor. Aqui vira 400 antes da escrita.
 */
function brandFieldError(field: "name" | "slug", value: unknown): string | null {
  const text = String(value ?? "").trim();
  if (!text) return `${field} é obrigatório`;
  if (text.length > 80) return `${field} deve ter no máximo 80 caracteres`;
  return null;
}

function actorOf(request: FastifyRequest): string | null {
  const user = (request as AdminRequest).user;
  return user?.sub ?? null;
}

/**
 * Desconto PIX em percentage inteira (0–100).
 *
 * Fonte única: `system_settings.commercial.pix_discount_percent` (o que a
 * vitrine anuncia). O campo por provedor em `gateway_configs` é ESPELHO
 * disso — as duas telas do painel escrevem na mesma fonte.
 */
function normalizePixPercent(value: unknown): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

/** Espelho: dados da loja → provedores (todas as linhas de gateway_configs). */
async function syncPixDiscountToGateways(db: Db, percent: number): Promise<void> {
  await db
    .update(schema.gatewayConfigs)
    .set({ pixDiscountPercent: percent, updatedAt: new Date() });
}

/**
 * Espelho: provedor → dados da loja.
 *
 * Grava em `system_settings.commercial` preservando as demais condições
 * comerciais (frete, parcelamento, contato) — só o desconto PIX muda.
 */
async function syncPixDiscountToSettings(db: Db, percent: number): Promise<void> {
  const rows = await db.select().from(schema.systemSettings);
  const current = rows.find((r) => r.key === "commercial");
  const value = (current?.value ?? {}) as Record<string, unknown>;
  const next = { ...value, pix_discount_percent: percent };
  if (current) {
    await db
      .update(schema.systemSettings)
      .set({ value: next as never, updatedAt: new Date() })
      .where(eq(schema.systemSettings.key, "commercial"));
    return;
  }
  await db.insert(schema.systemSettings).values({ key: "commercial", value: next as never });
}

/**
 * Painel administrativo — CMS, catálogo e operação.
 * Toda mutação persiste e deixa rastro em audit_logs.
 */
export function registerAdminRoutes(app: FastifyInstance, db: Db): void {
  const A = authMiddleware; // compat; cada rota declara adminGuard(mod,act)

  const audit = async (
    request: FastifyRequest,
    action: string,
    entity: string,
    entityId?: string,
  ): Promise<void> => {
    await db.insert(schema.auditLogs).values({
      actorUserId: actorOf(request),
      action,
      entity,
      entityId: entityId ?? null,
      ip: request.ip ?? null,
      correlationId: request.id ?? null,
    });
  };

  // ---------------------------------------------------------------- CSRF (B.3/B.1)
  app.get("/api/admin/csrf", { preHandler: [A, adminGuard("dashboard", "read")] }, async (request, reply) => {
    // Mesma função que a guarda confere: HMAC do valor do cookie de sessão.
    const cookies = (request as any).cookies;
    const raw = cookies?.aa_session ? String(cookies.aa_session) : "";
    reply.send({ token: raw ? csrfTokenFor(raw) : null });
  });

  app.get("/api/admin/me", { preHandler: [A, adminGuard("dashboard", "read")] }, async (request, reply) => {
    const u = (request as any).user as { sub?: string; role?: string; email?: string } | undefined;
    reply.send({ user: u ? { sub: u.sub, role: u.role, email: u.email } : null });
  });

  // Painel "Início": fila do dia, funil, vendas, estoque e prontidão do catálogo.
  // Uma chamada só — a tela não dispara 10 consultas independentes.
  app.get("/api/admin/dashboard", { preHandler: [A, adminGuard("dashboard", "read")] }, async (_request, reply) => {
    reply.send(await getDashboard(db));
  });

  // ---------------------------------------------------------------- Sessões (B.1)
  app.get("/api/admin/sessions", { preHandler: [A, adminGuard("dashboard", "read")] }, async (request, reply) => {
    const user = (request as any).user as { sub: string };
    const session = (request as any).session as { id: string };
    const items = await listActiveSessions(db, user.sub);
    reply.send({ items: items.map((s) => ({ ...s, current: s.id === session.id })) });
  });

  app.delete("/api/admin/sessions/:id", { preHandler: [A, adminGuard("dashboard", "read")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const actor = (request as any).user as { sub: string; role: string };
    const actorSession = (request as any).session as { id: string };
    const isSelf = id === actorSession.id;
    if (!isSelf) {
      const role = normalizeRole(actor.role);
      if (role !== "superadmin") return reply.status(403).send({ error: { code: "forbidden", message: "Só superadmin revoga sessões de outros usuários" } });
    }
    const ok = await revokeSession(db, id);
    if (!ok) return reply.status(404).send({ error: { code: "not_found", message: "Sessão não encontrada ou já revogada" } });
    await audit(request, "session.revoked", "sessions", id);
    reply.send({ revoked: true });
  });

  app.post("/api/admin/sessions/revoke-others", { preHandler: [A, adminGuard("dashboard", "read")] }, async (request, reply) => {
    const body = (request.body ?? {}) as { confirm?: boolean };
    if (body.confirm !== true) {
      return reply.status(400).send({ error: { code: "invalid_input", message: "Confirme a revogação das outras sessões" } });
    }
    const actor = (request as any).user as { sub: string };
    const actorSession = (request as any).session as { id: string };
    const n = await revokeAllUserSessions(db, actor.sub, actorSession.id);
    await audit(request, "session.revoked_others", "sessions", actor.sub);
    reply.send({ revoked: n });
  });

  // ---------------------------------------------------------------- Usuários (B.7: mudança de papel → outbox na mesma transação)
  app.get("/api/admin/users", { preHandler: [A, adminGuard("users", "read")] }, async (request, reply) => {
    const actor = (request as AdminRequest).user;
    const rows = await db
      .select({
        id: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
        role: schema.users.role,
        active: schema.users.active,
        mfaEnabled: schema.users.mfaEnabled,
        needsRoleReview: schema.users.needsRoleReview,
        lastLoginAt: schema.users.lastLoginAt,
        createdAt: schema.users.createdAt,
      })
      .from(schema.users)
      .orderBy(desc(schema.users.createdAt));
    reply.send({
      items: rows.map((r) => ({ ...r, role: normalizeRole(r.role) ?? r.role })),
      actor: {
        id: actor?.sub ?? null,
        role: normalizeRole(actor?.role) ?? actor?.role ?? null,
      },
    });
  });

  app.patch("/api/admin/users/:id", { preHandler: [A, adminGuard("users", "update")] }, async (request, reply) => {
    const actor = (request as any).user as { sub: string; role: string; email?: string };
    if (normalizeRole(actor.role) !== "superadmin") {
      return reply.status(403).send({ error: { code: "forbidden", message: "Só superadmin altera papéis" } });
    }
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { role?: string; confirm?: boolean };
    const newRole = body.role ? String(body.role) : "";
    if (!normalizeRole(newRole)) return reply.status(400).send({ error: { code: "invalid_input", message: "Papel inválido" } });
    if (id === actor.sub) {
      return reply.status(403).send({ error: { code: "forbidden", message: "Não é permitido alterar o próprio papel (autoelevação/bloqueio de segurança)" } });
    }
    const [target] = await db.select().from(schema.users).where(eq(schema.users.id, id)).limit(1);
    if (!target) return reply.status(404).send({ error: { code: "not_found", message: "Usuário não encontrado" } });
    const from = target.role;
    if (from === newRole) return reply.send({ user: { id, role: newRole } });

    const fromNorm = normalizeRole(from);
    const toNorm = normalizeRole(newRole);
    if (fromNorm === "superadmin" && toNorm !== "superadmin") {
      const supers = await db.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.active, true), eq(schema.users.role, "superadmin")));
      // also count legacy-mapped? roles stored as new names mostly; be safe
      const countActiveSupers = supers.length;
      if (countActiveSupers <= 1) {
        return reply.status(409).send({ error: { code: "last_superadmin", message: "Não é possível alterar o papel do último superadmin ativo" } });
      }
    }

    await (db as any).transaction(async (tx: any) => {
      await tx.update(schema.users).set({ role: newRole, needsRoleReview: false }).where(eq(schema.users.id, id));
      await tx.insert(schema.auditLogs).values({ action: "user.role_changed", entity: "users", entityId: id, actorUserId: actor.sub, after: { from, to: newRole } });
      await outboxNotify(tx, roleChangedBody({ targetEmail: target.email, from, to: newRole, by: actor.email ?? actor.sub }));
    });
    reply.send({ user: { id, role: newRole } });
  });

  // ---------------------------------------------------------------- Convites (B.3) — só superadmin
  app.get("/api/admin/invites", { preHandler: [A, adminGuard("users", "read")] }, async (request, reply) => {
    const actor = (request as any).user as { role: string };
    if (normalizeRole(actor.role) !== "superadmin") {
      return reply.status(403).send({ error: { code: "forbidden", message: "Só superadmin lista convites" } });
    }
    const items = await listInvites(db);
    reply.send({ items });
  });

  app.post("/api/admin/invites", { preHandler: [A, adminGuard("users", "create")] }, async (request, reply) => {
    const actor = (request as any).user as { sub: string; role: string };
    if (normalizeRole(actor.role) !== "superadmin") {
      return reply.status(403).send({ error: { code: "forbidden", message: "Só superadmin cria convites" } });
    }
    const body = (request.body ?? {}) as { email?: string; role?: string };
    const email = String(body.email ?? "").trim().toLowerCase();
    const role = body.role as Role;
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) {
      return reply.status(400).send({ error: { code: "invalid_input", message: "E-mail inválido" } });
    }
    try {
      const invite = await createInvite(db, { email, role, createdBy: actor.sub });
      await db.insert(schema.auditLogs).values({ action: "invite.created", entity: "admin_invites", entityId: invite.id, actorLabel: email, actorUserId: actor.sub });
      // token cru retornado uma única vez
      reply.status(201).send({ invite: { id: invite.id, email, role, expiresAt: invite.expiresAt, token: invite.token } });
    } catch (e: any) {
      const domain = domainError(e);
      if (domain) {
        return reply.status(domain.status).send({ error: { code: domain.code, message: domain.message || "Falha ao criar convite" } });
      }
      request.log.error({ err: e }, "erro nao-dominio sanitizado");
      return reply.status(500).send({ error: { code: "internal_error", message: "Erro interno" } });
    }
  });

  app.delete("/api/admin/invites/:id", { preHandler: [A, adminGuard("users", "delete")] }, async (request, reply) => {
    const actor = (request as any).user as { sub: string; role: string };
    if (normalizeRole(actor.role) !== "superadmin") {
      return reply.status(403).send({ error: { code: "forbidden", message: "Só superadmin revoga convites" } });
    }
    const { id } = request.params as { id: string };
    const ok = await revokeInvite(db, id);
    if (!ok) return reply.status(404).send({ error: { code: "not_found", message: "Convite não encontrado, já usado ou já removido" } });
    await audit(request, "invite.revoked", "admin_invites", id);
    reply.send({ revoked: true });
  });
  app.get("/api/admin/banners", { preHandler: [A, adminGuard("banners","read")] }, async (_request, reply) => {
    const compat = await bannerCompat(db);
    const rows = await db.select(bannerSelectCols(compat)).from(schema.banners).orderBy(asc(schema.banners.position));
    reply.send({
      items: rows.map((b) => ({
        ...b,
        title: decodeHtmlEntities(b.title),
        subtitle: b.subtitle ? decodeHtmlEntities(b.subtitle) : b.subtitle,
        eyebrow: b.eyebrow ? decodeHtmlEntities(b.eyebrow) : b.eyebrow,
        ctaLabel: b.ctaLabel ? decodeHtmlEntities(b.ctaLabel) : b.ctaLabel,
      })),
      // Modo/foco/tamanho (038) e texto-na-arte (047) só gravam com as colunas
      // no banco; o painel usa isto para avisar em vez de fingir que salvou.
      displayReady: compat.fit && compat.imageSize && compat.textInImage,
    });
  });

  app.post("/api/admin/banners", { preHandler: [A, adminGuard("banners","create")] }, async (request, reply) => {
    const body = request.body as BannerInput;
    if (!body?.title) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Título é obrigatório" } });
      return;
    }
    const kind = body.kind ?? "hero";
    // Banner hero É a imagem: sem imagem ele não entra no ar (a loja nunca
    // inventa foto por conta própria quando o banner vem sem).
    if (kind === "hero" && !body.imageUploadId && !body.imageDesktop) {
      reply.status(400);
      reply.send({ error: { code: "image_required", message: "Banner hero precisa de imagem. Envie a arte do banner antes de criar." } });
      return;
    }
    if (body.link && !bannerLinkOk(body.link)) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Link do banner inválido: use caminho interno (/catalogo) ou URL http(s)." } });
      return;
    }
    const compat = await bannerCompat(db);
    const hasImage = Boolean(body.imageUploadId || body.imageDesktop);
    // Sem a coluna em produção (migração 034 pendente de DDL), o alt não tem
    // onde gravar: não bloqueia o cadastro — ativa sozinho pós-migração.
    const altError = compat.imageAlt ? bannerAltError(hasImage, body.imageAlt) : null;
    if (altError) {
      reply.status(400);
      reply.send({ error: { code: "alt_required", message: altError } });
      return;
    }
    const display = normalizeBannerDisplay(body);
    const newBannerId = randomUUID();
    // INSERT em SQL explícito: o Drizzle lista TODAS as colunas da tabela no
    // INSERT (usando `default` nas ausentes), o que quebra em banco cuja
    // migração ainda não criou `image_alt`/`image_mobile_upload_id`. Aqui a
    // lista de colunas é montada conforme o esquema vivo — nada de coluna
    // inexistente no SQL.
    const columns = [
      "id", "title", "subtitle", "eyebrow", "cta_label",
      "image_desktop", "image_mobile", "image_upload_id",
      ...(compat.imageMobileUploadId ? ["image_mobile_upload_id"] : []),
      ...(compat.imageAlt ? ["image_alt"] : []),
      ...(compat.fit ? ["fit", "focal_x", "focal_y"] : []),
      ...(compat.imageSize ? ["image_width", "image_height"] : []),
      ...(compat.textInImage ? ["text_in_image"] : []),
      "link", "kind", "starts_at", "ends_at", "active", "position",
    ];
    const insertParams: unknown[] = [
      newBannerId,
      body.title,
      body.subtitle ?? "",
      body.eyebrow ?? "",
      body.ctaLabel ?? "",
      body.imageDesktop ?? null,
      body.imageMobile ?? null,
      body.imageUploadId ?? null,
      ...(compat.imageMobileUploadId ? [body.imageMobileUploadId ?? null] : []),
      ...(compat.imageAlt ? [body.imageAlt?.trim() ? body.imageAlt.trim() : null] : []),
      ...(compat.fit ? [display.fit, display.focalX, display.focalY] : []),
      ...(compat.imageSize ? [display.imageWidth, display.imageHeight] : []),
      ...(compat.textInImage ? [body.textInImage !== false] : []),
      body.link ?? null,
      kind,
      body.startsAt ? new Date(body.startsAt) : null,
      body.endsAt ? new Date(body.endsAt) : null,
      body.active ?? true,
      body.position ?? 0,
    ];
    await db.execute(
      sql`insert into "banners" (${sql.raw(columns.map((c) => `"${c}"`).join(", "))})
          values (${sql.join(insertParams.map((v) => sql`${v}`), sql`, `)})`,
    );
    const [row] = await db.select(bannerSelectCols(compat)).from(schema.banners).where(eq(schema.banners.id, newBannerId)).limit(1);
    await audit(request, "banner.created", "banners", row?.id);
    // Vitrine sem esperar o TTL do ISR: a loja purga o cache já neste save.
    await notifyStoreRevalidate(["/"]);
    reply.status(201);
    reply.send({ banner: row, displayReady: compat.fit && compat.imageSize && compat.textInImage });
  });

  app.patch("/api/admin/banners/:id", { preHandler: [A, adminGuard("banners","update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as Partial<BannerInput>;
    const compat = await bannerCompat(db);
    const display = normalizeBannerDisplay(body);
    const [current] = await db.select(bannerSelectCols(compat)).from(schema.banners).where(eq(schema.banners.id, id)).limit(1);
    if (!current) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Banner não encontrado" } });
      return;
    }
    const nextKind = body.kind ?? current.kind;
    const nextImage = body.imageUploadId !== undefined ? body.imageUploadId : current.imageUploadId;
    const nextDesktop = body.imageDesktop !== undefined ? body.imageDesktop : current.imageDesktop;
    if (nextKind === "hero" && !nextImage && !nextDesktop) {
      reply.status(400);
      reply.send({ error: { code: "image_required", message: "Banner hero precisa de imagem. Envie a arte do banner antes de salvar." } });
      return;
    }
    if (body.link && !bannerLinkOk(body.link)) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Link do banner inválido: use caminho interno (/catalogo) ou URL http(s)." } });
      return;
    }
    const nextAlt = body.imageAlt !== undefined ? body.imageAlt : (current as { imageAlt?: string | null }).imageAlt;
    const patchAltError = compat.imageAlt ? bannerAltError(Boolean(nextImage || nextDesktop), nextAlt) : null;
    if (patchAltError) {
      reply.status(400);
      reply.send({ error: { code: "alt_required", message: patchAltError } });
      return;
    }
    await db
      .update(schema.banners)
      .set({
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.subtitle !== undefined ? { subtitle: body.subtitle } : {}),
        ...(body.eyebrow !== undefined ? { eyebrow: body.eyebrow } : {}),
        ...(body.ctaLabel !== undefined ? { ctaLabel: body.ctaLabel } : {}),
        ...(body.imageDesktop !== undefined ? { imageDesktop: body.imageDesktop } : {}),
        ...(body.imageMobile !== undefined ? { imageMobile: body.imageMobile } : {}),
        ...(body.imageUploadId !== undefined ? { imageUploadId: body.imageUploadId } : {}),
        ...(compat.imageMobileUploadId && body.imageMobileUploadId !== undefined ? { imageMobileUploadId: body.imageMobileUploadId } : {}),
        ...(compat.imageAlt && body.imageAlt !== undefined ? { imageAlt: body.imageAlt?.trim() ? body.imageAlt.trim() : null } : {}),
        ...(body.link !== undefined ? { link: body.link } : {}),
        ...(body.kind !== undefined ? { kind: body.kind } : {}),
        ...(body.startsAt !== undefined ? { startsAt: body.startsAt ? new Date(body.startsAt) : null } : {}),
        ...(body.endsAt !== undefined ? { endsAt: body.endsAt ? new Date(body.endsAt) : null } : {}),
        ...(body.active !== undefined ? { active: body.active } : {}),
        ...(body.position !== undefined ? { position: body.position } : {}),
        ...(compat.fit && body.fit !== undefined ? { fit: display.fit } : {}),
        ...(compat.fit && body.focalX !== undefined ? { focalX: display.focalX } : {}),
        ...(compat.fit && body.focalY !== undefined ? { focalY: display.focalY } : {}),
        ...(compat.imageSize && body.imageWidth !== undefined ? { imageWidth: display.imageWidth } : {}),
        ...(compat.imageSize && body.imageHeight !== undefined ? { imageHeight: display.imageHeight } : {}),
        ...(compat.textInImage && body.textInImage !== undefined ? { textInImage: body.textInImage === true } : {}),
      })
      .where(eq(schema.banners.id, id));
    const row = (await db.select(bannerSelectCols(compat)).from(schema.banners).where(eq(schema.banners.id, id)).limit(1))[0];
    if (!row) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Banner não encontrado" } });
      return;
    }
    await audit(request, "banner.updated", "banners", id);
    await notifyStoreRevalidate(["/"]);
    reply.send({ banner: row, displayReady: compat.fit && compat.imageSize && compat.textInImage });
  });

  app.delete("/api/admin/banners/:id", { preHandler: [A, adminGuard("banners","delete")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await db.delete(schema.banners).where(eq(schema.banners.id, id));
    await audit(request, "banner.deleted", "banners", id);
    await notifyStoreRevalidate(["/"]);
    reply.send({ ok: true });
  });

  // ---------------------------------------------------------------- Banner image upload (admin)
  // POST /api/admin/banners/upload — base64 image → validates magic bytes/size → stores in banner_images
  // Returns { uploadId, mime, sizeBytes } for the admin UI to link to a banner.
  app.post("/api/admin/banners/upload", { bodyLimit: 4 * 1024 * 1024, preHandler: [A, csrfGuard, adminGuard("banners","create"), authRateLimit(uploadRateLimitRule)] }, async (request, reply) => {
    const userId = userIdOf(request);
    const body = request.body as { image: string };
    if (!body?.image) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Campo 'image' (base64) é obrigatório" } });
      return;
    }
    // Reuse AI image validation logic: decode base64, validate magic bytes, size limit (1MB for banners)
    const BANNER_MAX_BYTES = 1024 * 1024;
    const b64 = body.image.startsWith("data:") ? body.image.slice(body.image.indexOf(",") + 1) : body.image;
    if (!b64 || b64.length > Math.ceil((BANNER_MAX_BYTES * 4) / 3) + 1024) {
      reply.status(400);
      reply.send({ error: { code: "image_too_large", message: `Imagem excede ${Math.round(BANNER_MAX_BYTES / 1024)} KB. Comprima antes de enviar.` } });
      return;
    }
    let buf: Buffer;
    try {
      buf = Buffer.from(b64, "base64");
    } catch {
      reply.status(400);
      reply.send({ error: { code: "image_invalid", message: "Imagem em base64 inválida." } });
      return;
    }
    if (buf.length === 0 || buf.length > BANNER_MAX_BYTES) {
      reply.status(400);
      reply.send({ error: { code: "image_too_large", message: `Imagem excede ${Math.round(BANNER_MAX_BYTES / 1024)} KB.` } });
      return;
    }
    const mime = sniffImageMime(buf);
    if (!mime) {
      reply.status(400);
      reply.send({ error: { code: "image_type", message: "Formato não suportado: envie JPEG, PNG ou WebP." } });
      return;
    }
    // Converte no servidor para WebP leve (independente do cliente): banner
    // desktop é o formato natural — teto 1920 sem cortar proporção. Se o
    // sharp falhar, o buffer original é gravado como antes (converted:false).
    const transcoded = await transcodeToWebp(buf, { maxWidth: 1920, maxHeight: 1920 });
    // Tamanho real da arte pelo cabeçalho do arquivo — o formulário guarda
    // no banner para o palco nascer sem medir a imagem em runtime.
    const dims = parseImageSize(buf);
    const [row] = await db
      .insert(schema.bannerImages)
      .values({
        mime: transcoded.mime,
        bytes: transcoded.buffer,
        sizeBytes: transcoded.buffer.length,
      })
      .returning();
    await audit(request, "banner_image.uploaded", "banner_images", row?.id);
    reply.status(201);
    reply.send({ uploadId: row?.id, mime: row?.mime, sizeBytes: row?.sizeBytes, width: transcoded.width ?? dims?.width ?? null, height: transcoded.height ?? dims?.height ?? null });
  });

  // Upload de foto de produto (mesmo armazenamento de banner_images):
  // quem cadastra produto (papel estoque) nem sempre pode mexer em banners,
  // então o guard aqui é products:create, não banners:create.
  app.post("/api/admin/products/images/upload", { bodyLimit: 4 * 1024 * 1024, preHandler: [A, csrfGuard, adminGuard("products","create"), authRateLimit(uploadRateLimitRule)] }, async (request, reply) => {
    const userId = userIdOf(request);
    void userId;
    const body = request.body as { image: string };
    if (!body?.image) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Campo 'image' (base64) é obrigatório" } });
      return;
    }
    const MAX_BYTES = 1024 * 1024;
    const b64 = body.image.startsWith("data:") ? body.image.slice(body.image.indexOf(",") + 1) : body.image;
    if (!b64 || b64.length > Math.ceil((MAX_BYTES * 4) / 3) + 1024) {
      reply.status(400);
      reply.send({ error: { code: "image_too_large", message: "Imagem excede 1 MB. Comprima antes de enviar." } });
      return;
    }
    let buf: Buffer;
    try {
      buf = Buffer.from(b64, "base64");
    } catch {
      reply.status(400);
      reply.send({ error: { code: "image_invalid", message: "Imagem em base64 inválida." } });
      return;
    }
    if (buf.length === 0 || buf.length > MAX_BYTES) {
      reply.status(400);
      reply.send({ error: { code: "image_too_large", message: "Imagem excede 1 MB." } });
      return;
    }
    const mime = sniffImageMime(buf);
    if (!mime) {
      reply.status(400);
      reply.send({ error: { code: "image_type", message: "Formato não suportado: envie JPEG, PNG ou WebP." } });
      return;
    }
    // Converte no servidor para WebP leve (independente do cliente), teto
    // 1600x1600 sem ampliar nem cortar proporção. Se o sharp falhar, o
    // buffer original é gravado como antes (converted:false).
    const transcoded = await transcodeToWebp(buf, { maxWidth: 1600, maxHeight: 1600 });
    const [row] = await db
      .insert(schema.bannerImages)
      .values({ mime: transcoded.mime, bytes: transcoded.buffer, sizeBytes: transcoded.buffer.length })
      .returning();
    await audit(request, "product.image.uploaded", "banner_images", row?.id);
    reply.status(201);
    reply.send({ uploadId: row?.id, mime: row?.mime, sizeBytes: row?.sizeBytes });
  });

  // Arte pública do banner: a loja carrega /api/banners/image/:id direto.
  // Serve SOMENTE upload vinculado a um banner (desktop ou celular), com
  // mime da lista permitida — upload órfão, id inválido e SVG viram 404.
  // Rate limit leve por IP: endpoint pǧblico que serve bytes do DB.
  const bannerImageRateLimit = authRateLimit({
    scope: "store.bannerImage",
    max: 120,
    windowMs: 60_000,
    blockMs: 60_000,
    message: "Muitas requisições de imagem em pouco tempo. Aguarde um momento e tente de novo.",
  });

  app.get("/api/banners/image/:id", { preHandler: bannerImageRateLimit }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const notFound = () => {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Imagem não encontrada" } });
    };
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      notFound();
      return;
    }
    const [img] = await db.select().from(schema.bannerImages).where(eq(schema.bannerImages.id, id)).limit(1);
    const SERVABLE_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
    if (!img || !SERVABLE_MIME.has(img.mime)) {
      notFound();
      return;
    }
    const compat = await bannerCompat(db);
    const [linked] = await db
      .select({ id: schema.banners.id })
      .from(schema.banners)
      .where(
        compat.imageMobileUploadId
          ? or(eq(schema.banners.imageUploadId, id), eq(schema.banners.imageMobileUploadId, id))
          : eq(schema.banners.imageUploadId, id),
      )
      .limit(1);
    if (!linked) {
      // Foto de produto cadastrada na criação usa o mesmo armazenamento:
      // o vínculo é a URL pública gravada em product_images.
      const [productLinked] = await db
        .select({ id: schema.productImages.id })
        .from(schema.productImages)
        .where(eq(schema.productImages.url, `/api/banners/image/${id}`))
        .limit(1);
      if (!productLinked) {
        notFound();
        return;
      }
    }
    reply
      .header("content-type", img.mime)
      .header("content-length", String(img.bytes.length))
      .header("cache-control", "public, max-age=31536000, immutable");
    reply.send(img.bytes);
  });

  // ---------------------------------------------------------------- Seções da homepage
  app.get("/api/admin/homepage-sections", { preHandler: [A, adminGuard("homepage","read")] }, async (_request, reply) => {
    const rows = await db
      .select()
      .from(schema.homepageSections)
      .orderBy(asc(schema.homepageSections.position));
    reply.send({
      items: rows.map((s) => ({
        ...s,
        title: s.title ? decodeHtmlEntities(s.title) : s.title,
        subtitle: s.subtitle ? decodeHtmlEntities(s.subtitle) : s.subtitle,
      })),
    });
  });

  app.post("/api/admin/homepage-sections", { preHandler: [A, adminGuard("homepage","create")] }, async (request, reply) => {
    const body = request.body as SectionInput;
    if (!body?.kind) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Tipo da seção é obrigatório" } });
      return;
    }
    const [row] = await db
      .insert(schema.homepageSections)
      .values({
        kind: body.kind,
        title: body.title ?? "",
        subtitle: body.subtitle ?? "",
        position: body.position ?? 0,
        active: body.active ?? true,
        config: (body.config ?? {}) as Record<string, unknown>,
      })
      .returning();
    await audit(request, "homepage_section.created", "homepage_sections", row?.id);
    await notifyStoreRevalidate(["/"]);
    reply.status(201);
    reply.send({ section: row });
  });

  app.patch("/api/admin/homepage-sections/:id", { preHandler: [A, adminGuard("homepage","update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as Partial<SectionInput>;
    const [row] = await db
      .update(schema.homepageSections)
      .set({
        ...(body.kind !== undefined ? { kind: body.kind } : {}),
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.subtitle !== undefined ? { subtitle: body.subtitle } : {}),
        ...(body.position !== undefined ? { position: body.position } : {}),
        ...(body.active !== undefined ? { active: body.active } : {}),
        ...(body.config !== undefined ? { config: body.config as Record<string, unknown> } : {}),
      })
      .where(eq(schema.homepageSections.id, id))
      .returning();
    if (!row) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Seção não encontrada" } });
      return;
    }
    await audit(request, "homepage_section.updated", "homepage_sections", id);
    await notifyStoreRevalidate(["/"]);
    reply.send({ section: row });
  });

  app.post("/api/admin/homepage-sections/reorder", { preHandler: [A, adminGuard("homepage","update")] }, async (request, reply) => {
    const body = request.body as { ids?: string[] };
    const ids = body?.ids ?? [];
    for (const [index, id] of ids.entries()) {
      await db
        .update(schema.homepageSections)
        .set({ position: index })
        .where(eq(schema.homepageSections.id, id));
    }
    await audit(request, "homepage_section.reordered", "homepage_sections");
    await notifyStoreRevalidate(["/"]);
    reply.send({ ok: true, count: ids.length });
  });

  app.delete("/api/admin/homepage-sections/:id", { preHandler: [A, adminGuard("homepage","delete")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await db.delete(schema.homepageSections).where(eq(schema.homepageSections.id, id));
    await audit(request, "homepage_section.deleted", "homepage_sections", id);
    await notifyStoreRevalidate(["/"]);
    reply.send({ ok: true });
  });

  // ---------------------------------------------------------------- Categorias
  app.get("/api/admin/categories", { preHandler: [A, adminGuard("categories","read")] }, async (_request, reply) => {
    const rows = await db
      .select()
      .from(schema.categories)
      .orderBy(asc(schema.categories.position), asc(schema.categories.name));
    const tree = rows
      .filter((c) => !c.parentId)
      .map((root) => ({
        ...root,
        name: decodeHtmlEntities(root.name),
        children: rows
          .filter((c) => c.parentId === root.id)
          .map((c) => ({
            ...c,
            name: decodeHtmlEntities(c.name),
            children: rows.filter((g) => g.parentId === c.id).map((g) => ({ ...g, name: decodeHtmlEntities(g.name) })),
          })),
      }));
    reply.send({ items: tree, total: rows.length });
  });

  app.post("/api/admin/categories", { preHandler: [A, adminGuard("categories","create")] }, async (request, reply) => {
    const body = request.body as CategoryInput;
    if (!body?.name || !body?.slug) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Nome e slug são obrigatórios" } });
      return;
    }
    const [row] = await db
      .insert(schema.categories)
      .values({
        name: body.name,
        slug: body.slug,
        parentId: body.parentId ?? null,
        description: body.description ?? "",
        imageUrl: body.imageUrl ?? null,
        seoTitle: body.seoTitle ?? null,
        seoDescription: body.seoDescription ?? null,
        ageRestricted: body.ageRestricted ?? false,
        active: body.active ?? true,
        position: body.position ?? 0,
      })
      .returning();
    await audit(request, "category.created", "categories", row?.id);
    reply.status(201);
    reply.send({ category: row });
  });

  app.patch("/api/admin/categories/:id", { preHandler: [A, adminGuard("categories","update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as Partial<CategoryInput>;
    if (body.parentId === id) { reply.status(400); reply.send({ error: { code: "invalid_input", message: "Categoria n?o pode ser pai de si mesma." } }); return; }
    if (body.parentId) {
      let cur: string | null = body.parentId;
      for (let i = 0; i < 20 && cur; i++) {
        if (cur === id) { reply.status(400); reply.send({ error: { code: "invalid_input", message: "Ciclo de categoria n?o permitido." } }); return; }
        const [p] = await db.select({ parentId: schema.categories.parentId }).from(schema.categories).where(eq(schema.categories.id, cur)).limit(1);
        cur = (p?.parentId as string | null) ?? null;
      }
    }
    const [row] = await db
      .update(schema.categories)
      .set({
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.slug !== undefined ? { slug: body.slug } : {}),
        ...(body.parentId !== undefined ? { parentId: body.parentId } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.imageUrl !== undefined ? { imageUrl: body.imageUrl } : {}),
        ...(body.seoTitle !== undefined ? { seoTitle: body.seoTitle } : {}),
        ...(body.seoDescription !== undefined ? { seoDescription: body.seoDescription } : {}),
        ...(body.ageRestricted !== undefined ? { ageRestricted: body.ageRestricted } : {}),
        ...(body.active !== undefined ? { active: body.active } : {}),
        ...(body.position !== undefined ? { position: body.position } : {}),
      })
      .where(eq(schema.categories.id, id))
      .returning();
    if (!row) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Categoria não encontrada" } });
      return;
    }
    await audit(request, "category.updated", "categories", id);
    reply.send({ category: row });
  });

  // CAT-12: prévia do impacto de mudar 18+ na categoria (antes de salvar).
  app.get("/api/admin/categories/:id/age-impact", { preHandler: [A, adminGuard("categories","read")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const q = request.query as Record<string, string | undefined>;
    const next = q.next === "true";
    const [cat] = await db.select({ id: schema.categories.id, name: schema.categories.name, ageRestricted: schema.categories.ageRestricted }).from(schema.categories).where(eq(schema.categories.id, id)).limit(1);
    if (!cat) { reply.status(404).send({ error: { code: "not_found", message: "Categoria não encontrada" } }); return; }
    // Regra efetiva hoje: produto.ageRestricted OR categoria.ageRestricted.
    // O toggle da categoria só muda o resultado dos produtos que NÃO são 18+ por si.
    const rows = await db
      .select({ id: schema.products.id, name: schema.products.name, slug: schema.products.slug, productAgeRestricted: schema.products.ageRestricted })
      .from(schema.products)
      .where(eq(schema.products.categoryId, id));
    const affected = rows.filter((p) => !p.productAgeRestricted);
    const beforeRestricted = cat.ageRestricted;
    const willChange = beforeRestricted !== next;
    const sample = affected.slice(0, 12).map((p) => ({ id: p.id, name: p.name, slug: p.slug }));
    reply.send({
      category: { id: cat.id, name: cat.name, ageRestricted: cat.ageRestricted },
      next,
      totalProducts: rows.length,
      affectedCount: willChange ? affected.length : 0,
      unaffectedOwnFlagCount: rows.length - affected.length,
      sample,
      message: !willChange
        ? "Nenhuma mudança: o valor escolhido já é o atual."
        : next
          ? affected.length + " produto(s) desta categoria passarão a exigir 18+ (além de " + (rows.length - affected.length) + " que já exigem por flag própria)."
          : affected.length + " produto(s) desta categoria deixarão de exigir 18+ por herança da categoria (" + (rows.length - affected.length) + " continuam exigindo por flag própria).",
    });
  });

  // Avaliações (PDP-04): fila de moderação — nasce pendente, só aprovado é público.
  app.get("/api/admin/reviews", { preHandler: [A, adminGuard("products","read")] }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const status = q.status === "aprovado" || q.status === "rejeitado" ? q.status : "pendente";
    const rows = await db
      .select({
        id: schema.productReviews.id,
        rating: schema.productReviews.rating,
        title: schema.productReviews.title,
        body: schema.productReviews.body,
        status: schema.productReviews.status,
        createdAt: schema.productReviews.createdAt,
        productName: schema.products.name,
        productSlug: schema.products.slug,
        customerName: schema.customers.name,
        customerEmail: schema.customers.email,
      })
      .from(schema.productReviews)
      .innerJoin(schema.products, eq(schema.products.id, schema.productReviews.productId))
      .innerJoin(schema.customers, eq(schema.customers.id, schema.productReviews.customerId))
      .where(eq(schema.productReviews.status, status))
      .orderBy(desc(schema.productReviews.createdAt))
      .limit(100);
    reply.send({ reviews: rows });
  });

  app.patch("/api/admin/reviews/:id/moderate", { preHandler: [A, adminGuard("products","update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { status?: string };
    if (body.status !== "aprovado" && body.status !== "rejeitado") {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Status inválido: use aprovado ou rejeitado." } });
      return;
    }
    const [row] = await db
      .update(schema.productReviews)
      .set({ status: body.status, moderatedAt: new Date(), moderatedBy: userIdOf(request) })
      .where(eq(schema.productReviews.id, id))
      .returning();
    if (!row) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Avaliação não encontrada" } });
      return;
    }
    await audit(request, "review.moderated", "product_reviews", id);
    reply.send({ review: row });
  });

  // Perguntas (PDP-08): aprovar publica; responder junto grava a resposta da loja.
  app.get("/api/admin/questions", { preHandler: [A, adminGuard("products","read")] }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const status = q.status === "aprovado" || q.status === "rejeitado" ? q.status : "pendente";
    const rows = await db
      .select({
        id: schema.productQuestions.id,
        question: schema.productQuestions.question,
        answer: schema.productQuestions.answer,
        status: schema.productQuestions.status,
        createdAt: schema.productQuestions.createdAt,
        answeredAt: schema.productQuestions.answeredAt,
        productName: schema.products.name,
        productSlug: schema.products.slug,
        customerName: schema.customers.name,
        customerEmail: schema.customers.email,
      })
      .from(schema.productQuestions)
      .innerJoin(schema.products, eq(schema.products.id, schema.productQuestions.productId))
      .innerJoin(schema.customers, eq(schema.customers.id, schema.productQuestions.customerId))
      .where(eq(schema.productQuestions.status, status))
      .orderBy(desc(schema.productQuestions.createdAt))
      .limit(100);
    reply.send({ questions: rows });
  });

  app.patch("/api/admin/questions/:id/moderate", { preHandler: [A, adminGuard("products","update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { status?: string; answer?: string };
    if (body.status !== "aprovado" && body.status !== "rejeitado") {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Status inválido: use aprovado ou rejeitado." } });
      return;
    }
    try {
      const row = await moderateQuestion(db, {
        id,
        status: body.status,
        answer: body.status === "aprovado" ? body.answer ?? null : null,
        adminUserId: userIdOf(request),
      });
      await audit(request, "question.moderated", "product_questions", id);
      reply.send({ question: row });
    } catch (err) {
      if ((err as { status?: number }).status === 404) {
        reply.status(404);
        reply.send({ error: { code: "not_found", message: "Pergunta não encontrada" } });
        return;
      }
      throw err;
    }
  });

  app.delete("/api/admin/categories/:id", { preHandler: [A, adminGuard("categories","delete")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const children = await db
      .select({ id: schema.categories.id })
      .from(schema.categories)
      .where(eq(schema.categories.parentId, id));
    if (children.length > 0) {
      reply.status(409);
      reply.send({
        error: {
          code: "has_children",
          message: "A categoria tem subcategorias. Mova ou remova as filhas antes.",
        },
      });
      return;
    }
        const used = await db.select({ id: schema.products.id }).from(schema.products).where(eq(schema.products.categoryId, id)).limit(1);
    if (used.length > 0) { reply.status(409); reply.send({ error: { code: "in_use", message: "A categoria tem produtos vinculados." } }); return; }
await db.delete(schema.categories).where(eq(schema.categories.id, id));
    await audit(request, "category.deleted", "categories", id);
    reply.send({ ok: true });
  });

  // ---------------------------------------------------------------- Marcas
  app.get("/api/admin/brands", { preHandler: [A, adminGuard("brands","read")] }, async (_request, reply) => {
    const rows = await db
      .select()
      .from(schema.brands)
      .orderBy(asc(schema.brands.position), asc(schema.brands.name));
    reply.send({
      items: rows.map((b) => ({
        ...b,
        name: decodeHtmlEntities(b.name),
        description: b.description ? decodeHtmlEntities(b.description) : b.description,
      })),
    });
  });

  app.post("/api/admin/brands", { preHandler: [A, adminGuard("brands","create")] }, async (request, reply) => {
    const body = request.body as BrandInput;
    const invalid = brandFieldError("name", body?.name) ?? brandFieldError("slug", body?.slug);
    if (invalid) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: invalid } });
      return;
    }
    const [row] = await db
      .insert(schema.brands)
      .values({
        name: body.name,
        slug: body.slug,
        logoUrl: body.logoUrl ?? null,
        description: body.description ?? "",
        seoTitle: (body as any).seoTitle ?? null,
        seoDescription: (body as any).seoDescription ?? null,
        active: body.active ?? true,
        position: body.position ?? 0,
      })
      .returning();
    await audit(request, "brand.created", "brands", row?.id);
    reply.status(201);
    reply.send({ brand: row });
  });

  app.patch("/api/admin/brands/:id", { preHandler: [A, adminGuard("brands","update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as Partial<BrandInput>;
    const invalid =
      body.name !== undefined ? brandFieldError("name", body.name) : body.slug !== undefined ? brandFieldError("slug", body.slug) : null;
    if (invalid) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: invalid } });
      return;
    }
    const [row] = await db
      .update(schema.brands)
      .set({
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.slug !== undefined ? { slug: body.slug } : {}),
        ...(body.logoUrl !== undefined ? { logoUrl: body.logoUrl } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...((body as any).seoTitle !== undefined ? { seoTitle: (body as any).seoTitle } : {}),
        ...((body as any).seoDescription !== undefined ? { seoDescription: (body as any).seoDescription } : {}),
        ...(body.active !== undefined ? { active: body.active } : {}),
        ...(body.position !== undefined ? { position: body.position } : {}),
      })
      .where(eq(schema.brands.id, id))
      .returning();
    if (!row) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Marca não encontrada" } });
      return;
    }
    await audit(request, "brand.updated", "brands", id);
    reply.send({ brand: row });
  });

  app.delete("/api/admin/brands/:id", { preHandler: [A, adminGuard("brands","delete")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const used = await db
      .select({ id: schema.products.id })
      .from(schema.products)
      .where(eq(schema.products.brandId, id))
      .limit(1);
    if (used.length > 0) {
      reply.status(409);
      reply.send({ error: { code: "in_use", message: "A marca tem produtos vinculados." } });
      return;
    }
    await db.delete(schema.brands).where(eq(schema.brands.id, id));
    await audit(request, "brand.deleted", "brands", id);
    reply.send({ ok: true });
  });

  // ---------------------------------------------------------------- Produto: ficha, galeria, relacionados
  // B.7: alteração de preço em massa → idempotente, transação única, histórico por variante, outbox na mesma transação
  app.post("/api/admin/products/bulk-price", { preHandler: [A, adminGuard("products", "update")] }, async (request, reply) => {
    const actor = (request as any).user as { sub: string; email?: string; role?: string };
    const body = (request.body ?? {}) as { percent?: number; productIds?: string[]; idempotencyKey?: string };
    const percent = Number(body.percent);
    if (!Number.isFinite(percent) || percent === 0 || percent < -90 || percent > 500) {
      return reply.status(400).send({ error: { code: "invalid_input", message: "percent deve ser um numero != 0 entre -90 e 500" } });
    }
    const ids = Array.isArray(body.productIds) ? body.productIds.filter(Boolean).map(String) : null;
    const idemKey = typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 255)
      : (typeof request.headers["idempotency-key"] === "string" ? String(request.headers["idempotency-key"]).trim().slice(0, 255) : null);
    const payloadHash = createHash("sha256").update(JSON.stringify({ action: "bulk_price", percent, productIds: ids ? [...ids].sort() : null })).digest("hex");

    async function runBulk(tx: any) {
      let variants = await tx.select({ id: schema.productVariants.id, productId: schema.productVariants.productId, sku: schema.productVariants.sku, priceCents: schema.productVariants.priceCents }).from(schema.productVariants);
      if (ids && ids.length) variants = variants.filter((v: any) => ids.includes(String(v.productId)));
      const factor = 1 + percent / 100;
      const history: any[] = [];
      for (const v of variants) {
        const next = Math.max(0, Math.round(v.priceCents * factor));
        if (next === v.priceCents) continue;
        await tx.update(schema.productVariants).set({ priceCents: next }).where(eq(schema.productVariants.id, v.id));
        history.push({ productId: v.productId, actorUserId: actor.sub, actorLabel: actor.email ?? actor.sub, field: "variant.bulk_price", beforeValue: { variantId: v.id, sku: v.sku, priceCents: v.priceCents, percent }, afterValue: { variantId: v.id, sku: v.sku, priceCents: next } });
      }
      await appendProductHistory(tx, history);
      await tx.insert(schema.auditLogs).values({ action: "product.bulk_price_change", entity: "product_variants", actorUserId: actor.sub, after: { percent, matched: variants.length, updated: history.length, productIds: ids } } as any);
      await outboxNotify(tx, bulkPriceBody({ count: history.length, by: actor.email ?? actor.sub, mode: `${percent}%` }));
      return { ok: true, percent, matched: variants.length, updated: history.length, idempotencyKey: idemKey, replayed: false };
    }

    if (idemKey) {
      const existing = await db.select().from(schema.idempotencyKeys).where(and(eq(schema.idempotencyKeys.key, idemKey), eq(schema.idempotencyKeys.action, "bulk_price"))).limit(1);
      if (existing[0]) {
        if ((existing[0] as any).payloadHash && (existing[0] as any).payloadHash !== payloadHash) {
          return reply.status(409).send({ error: { code: "idempotency_conflict", message: "Idempotency key ja usada com payload diferente." } });
        }
        return reply.send({ ...(existing[0].result as any || {}), replayed: true });
      }
      try {
        const result = await (db as any).transaction(async (tx: any) => {
          const ex2 = await tx.select().from(schema.idempotencyKeys).where(and(eq(schema.idempotencyKeys.key, idemKey), eq(schema.idempotencyKeys.action, "bulk_price"))).limit(1);
          if (ex2[0]) return { cached: true, row: ex2[0] };
          const res = await runBulk(tx);
          await tx.insert(schema.idempotencyKeys).values({ key: idemKey, action: "bulk_price", payloadHash, result: res } as any);
          return { cached: false, res };
        });
        if ((result as any).cached) {
          const row = (result as any).row;
          if ((row as any).payloadHash && (row as any).payloadHash !== payloadHash) return reply.status(409).send({ error: { code: "idempotency_conflict", message: "Idempotency key ja usada com payload diferente." } });
          return reply.send({ ...(row.result as any || {}), replayed: true });
        }
        return reply.send((result as any).res);
      } catch (e: any) {
        if (/unique|duplicate/i.test(String(e?.message || e?.cause?.message || ""))) {
          const row = (await db.select().from(schema.idempotencyKeys).where(and(eq(schema.idempotencyKeys.key, idemKey), eq(schema.idempotencyKeys.action, "bulk_price"))).limit(1))[0];
          if (row) {
            if ((row as any).payloadHash && (row as any).payloadHash !== payloadHash) return reply.status(409).send({ error: { code: "idempotency_conflict", message: "Idempotency key ja usada com payload diferente." } });
            return reply.send({ ...(row.result as any || {}), replayed: true });
          }
        }
        throw e;
      }
    }

    const result = await (db as any).transaction(async (tx: any) => runBulk(tx));
    reply.send(result);
  });

  app.get("/api/admin/products/:id", { preHandler: [A, adminGuard("products","read")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const rows = await db.select().from(schema.products).where(eq(schema.products.id, id)).limit(1);
    const product = rows[0];
    if (!product) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Produto não encontrado" } });
      return;
    }
    const variants = await db
      .select()
      .from(schema.productVariants)
      .where(eq(schema.productVariants.productId, id));
    const [images, specs, related, compatible, stock] = await Promise.all([
      db.select().from(schema.productImages).where(eq(schema.productImages.productId, id)).orderBy(asc(schema.productImages.position)),
      db.select().from(schema.productSpecs).where(eq(schema.productSpecs.productId, id)).orderBy(asc(schema.productSpecs.position)),
      db.select().from(schema.relatedProducts).where(eq(schema.relatedProducts.productId, id)),
      db.select().from(schema.compatibleProducts).where(eq(schema.compatibleProducts.productId, id)).orderBy(asc(schema.compatibleProducts.position)),
      variants.length
        ? db
            .select()
            .from(schema.inventory)
            .where(
              inArray(
                schema.inventory.variantId,
                variants.map((v) => v.id),
              ),
            )
        : Promise.resolve([]),
    ]);
    const role = normalizeRole((request as any).user?.role);
    const prod: any = { ...product };
    if (!canSeeCost(role)) delete prod.costCents;
    reply.send({
      product: prod,
      variants: variants.map((v) => ({ ...v, inventory: stock.find((s) => s.variantId === v.id) ?? null })),
      images,
      specs,
      related,
      compatible,
    });
  });

  app.post("/api/admin/products/:id/images", { preHandler: [A, adminGuard("products","update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { url?: string; alt?: string; kind?: string };
    if (!body?.url) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "URL da imagem é obrigatória" } });
      return;
    }
    const existing = await db
      .select({ position: schema.productImages.position })
      .from(schema.productImages)
      .where(eq(schema.productImages.productId, id));
    const position = existing.reduce((max, i) => Math.max(max, i.position), -1) + 1;
    const [row] = await db
      .insert(schema.productImages)
      .values({ productId: id, url: body.url, alt: body.alt ?? "", kind: body.kind ?? "image", position })
      .returning();
    await audit(request, "product.image.added", "products", id);
    reply.status(201);
    reply.send({ image: row });
  });

  app.delete("/api/admin/products/:id/images/:imageId", { preHandler: [A, adminGuard("products","update")] }, async (request, reply) => {
    const { id, imageId } = request.params as { id: string; imageId: string };
    await db.delete(schema.productImages).where(eq(schema.productImages.id, imageId));
    await audit(request, "product.image.removed", "products", id);
    reply.send({ ok: true });
  });

  app.post("/api/admin/products/:id/specs", { preHandler: [A, adminGuard("products","update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { key?: string; label?: string; value?: string };
    if (!body?.label || !body?.value) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Label e value são obrigatórios" } });
      return;
    }
    const existing = await db
      .select({ position: schema.productSpecs.position })
      .from(schema.productSpecs)
      .where(eq(schema.productSpecs.productId, id));
    const position = existing.reduce((max, s) => Math.max(max, s.position), -1) + 1;
    const [row] = await db
      .insert(schema.productSpecs)
      .values({
        productId: id,
        key: (body.key ?? body.label).toLowerCase().replace(/\s+/g, "-").slice(0, 60),
        label: body.label,
        value: body.value,
        position,
      })
      .returning();
    await audit(request, "product.spec.added", "products", id);
    reply.status(201);
    reply.send({ spec: row });
  });

  app.delete("/api/admin/products/:id/specs/:specId", { preHandler: [A, adminGuard("products","update")] }, async (request, reply) => {
    const { id, specId } = request.params as { id: string; specId: string };
    await db.delete(schema.productSpecs).where(eq(schema.productSpecs.id, specId));
    await audit(request, "product.spec.removed", "products", id);
    reply.send({ ok: true });
  });

  app.post("/api/admin/products/:id/related", { preHandler: [A, adminGuard("products","update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { relatedProductId?: string };
    if (!body?.relatedProductId) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "relatedProductId é obrigatório" } });
      return;
    }
    const existing = await db
      .select({ id: schema.relatedProducts.id })
      .from(schema.relatedProducts)
      .where(eq(schema.relatedProducts.productId, id));
    const position = existing.length;
    const [row] = await db
      .insert(schema.relatedProducts)
      .values({ productId: id, relatedProductId: body.relatedProductId, position })
      .onConflictDoNothing()
      .returning();
    await audit(request, "product.related.added", "products", id);
    reply.status(201);
    reply.send({ related: row ?? null });
  });

  app.delete("/api/admin/products/:id/related/:relatedId", { preHandler: [A, adminGuard("products","update")] }, async (request, reply) => {
    const { id, relatedId } = request.params as { id: string; relatedId: string };
    await db
      .delete(schema.relatedProducts)
      .where(and(eq(schema.relatedProducts.productId, id), eq(schema.relatedProducts.relatedProductId, relatedId)));
    await audit(request, "product.related.removed", "products", id);
    reply.send({ ok: true });
  });

    // ---------------------------------------------------------------- Importa??o CSV do cat?logo (FASE 3B: preview + confirma??o expl?cita)
  app.post("/api/admin/catalog/import/preview", { preHandler: [A, adminGuard("products", "update")] }, async (request, reply) => {
    const body = (request.body ?? {}) as { file?: string; filename?: string; mime?: string };
    const fileText = String(body.file ?? "");
    const preview = await validateAndPreview(db, { file: fileText, filename: body.filename, mime: body.mime, sizeBytes: Buffer.byteLength(fileText, "utf8") });
    await audit(request, "catalog.import.preview", "products", undefined);
    if (preview.errors?.some((e) => e.code === "file_too_large")) reply.status(413);
    reply.send(preview);
  });

  app.post("/api/admin/catalog/import/apply", { preHandler: [A, adminGuard("products", "update")] }, async (request, reply) => {
    const body = (request.body ?? {}) as { file?: string; filename?: string; mime?: string; checksum?: string };
    const fileText = String(body.file ?? "");
    const checksum = String(body.checksum ?? "");
    if (!checksum) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "checksum da pr?-visualiza??o ? obrigat?rio para aplicar." } });
      return;
    }
    const actor = request as AdminRequest;
    const result = await confirmAndApply(db, {
      file: fileText,
      filename: body.filename,
      mime: body.mime,
      sizeBytes: Buffer.byteLength(fileText, "utf8"),
      checksum,
      actorUserId: actor.user?.sub ?? null,
      actorLabel: null,
    });
    if (result.errors.length && result.created === 0 && result.updated === 0) {
      const code = result.errors[0]?.code;
      if (code === "checksum_mismatch") reply.status(409);
      else if (code === "file_too_large") reply.status(413);
      else reply.status(400);
    }
    await audit(request, "catalog.import.applied", "products", undefined);
    reply.send(result);
  });

  // ---------------------------------------------------------------- Compatíveis (3A)
  app.post("/api/admin/products/:id/compatible", { preHandler: [A, adminGuard("products","update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { compatibleProductId?: string };
    if (!body?.compatibleProductId) { reply.status(400); reply.send({ error: { code: "invalid_input", message: "compatibleProductId é obrigatório" } }); return; }
    const existing = await db.select({ id: schema.compatibleProducts.id }).from(schema.compatibleProducts).where(eq(schema.compatibleProducts.productId, id));
    const [row] = await db.insert(schema.compatibleProducts).values({ productId: id, compatibleProductId: body.compatibleProductId, position: existing.length } as any).onConflictDoNothing().returning();
    await audit(request, "product.compatible.added", "products", id);
    reply.status(201); reply.send({ compatible: row ?? null });
  });

  app.delete("/api/admin/products/:id/compatible/:compatibleId", { preHandler: [A, adminGuard("products","update")] }, async (request, reply) => {
    const { id, compatibleId } = request.params as { id: string; compatibleId: string };
    await db.delete(schema.compatibleProducts).where(and(eq(schema.compatibleProducts.productId, id), eq(schema.compatibleProducts.compatibleProductId, compatibleId)));
    await audit(request, "product.compatible.removed", "products", id);
    reply.send({ ok: true });
  });

  // ---------------------------------------------------------------- Histórico (3A, append-only)
  app.get("/api/admin/products/:id/history", { preHandler: [A, adminGuard("products","read")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const rows = await db.select().from(schema.productChangeHistory).where(eq(schema.productChangeHistory.productId, id)).orderBy(desc(schema.productChangeHistory.createdAt)).limit(200);
    reply.send({ items: rows });
  });

  // ---------------------------------------------------------------- Galeria: reordenar
  app.post("/api/admin/products/:id/images/reorder", { preHandler: [A, adminGuard("products","update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { order?: string[] };
    const order = Array.isArray(body?.order) ? body.order : [];
    for (let i = 0; i < order.length; i++) {
      const imageId = order[i];
      if (!imageId) continue;
      await db.update(schema.productImages).set({ position: i } as any).where(and(eq(schema.productImages.id, imageId), eq(schema.productImages.productId, id)));
    }
    await audit(request, "product.images.reordered", "products", id);
    reply.send({ ok: true });
  });

  // Compatibilidade: legado n?o aplica (evita aplica??o sem preview/confirma??o).
  app.post("/api/admin/catalog/import", { preHandler: [A, adminGuard("products", "update")] }, async (_request, reply) => {
    reply.status(400);
    reply.send({ error: { code: "use_two_step_import", message: "Use /api/admin/catalog/import/preview e /api/admin/catalog/import/apply (pr?-visualiza??o + confirma??o expl?cita)." } });
  });

// ---------------------------------------------------------------- Preço e estoque da variante
  app.patch("/api/admin/variants/:id", { preHandler: [A, adminGuard("products","update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { priceCents?: number; promoPriceCents?: number | null; weightGrams?: number; active?: boolean; stockPhysical?: number; stockMin?: number };
    const badNum = (v: unknown) => typeof v === "number" && (!Number.isFinite(v) || v < 0);
    if (badNum(body.priceCents) || badNum(body.promoPriceCents as any) || badNum(body.weightGrams) || badNum(body.stockPhysical) || badNum(body.stockMin)) {
      return reply.status(400).send({ error: { code: "invalid_input", message: "Preço, estoque e peso não podem ser negativos." } });
    }
    const actor = (request as any).user as { sub?: string; email?: string; role?: string } | undefined;
    const actorId = actor?.sub ?? actorOf(request);
    const actorLabel = actor?.email ?? actor?.role ?? null;

    try {
      const result = await (db as any).transaction(async (tx: any) => {
        const vRows = await tx.select().from(schema.productVariants).where(eq(schema.productVariants.id, id)).for("update").limit(1);
        const beforeV = vRows[0];
        if (!beforeV) throw Object.assign(new Error("not_found"), { statusCode: 404, code: "not_found" });

        // inventory lock (cria se ausente, com reserved=0)
        let invRows = await tx.select().from(schema.inventory).where(eq(schema.inventory.variantId, id)).for("update").limit(1);
        if (!invRows[0]) {
          await tx.insert(schema.inventory).values({ variantId: id, physical: 0, reserved: 0, minQuantity: 0 });
          invRows = await tx.select().from(schema.inventory).where(eq(schema.inventory.variantId, id)).for("update").limit(1);
        }
        const inv = invRows[0]!;
        const reserved = inv.reserved ?? 0;
        const nextPhysical = body.stockPhysical !== undefined ? (body.stockPhysical | 0) : inv.physical;
        const nextMin = body.stockMin !== undefined ? (body.stockMin | 0) : inv.minQuantity;
        if (nextPhysical < 0 || nextMin < 0) throw Object.assign(new Error("negative"), { statusCode: 400, code: "invalid_input", message: "Estoque não pode ser negativo." });
        // regra: f?sico nunca abaixo do reservado (alinhado a adjustStock/reserveStock)
        if (nextPhysical < reserved) throw Object.assign(new Error("below_reserved"), { statusCode: 409, code: "below_reserved", message: "Estoque físico não pode ficar abaixo do reservado (" + reserved + ")." });

        const vSet: any = {};
        if (body.priceCents !== undefined) vSet.priceCents = body.priceCents | 0;
        if (body.promoPriceCents !== undefined) vSet.promoPriceCents = body.promoPriceCents == null ? null : (body.promoPriceCents | 0);
        if (body.weightGrams !== undefined) vSet.weightGrams = body.weightGrams | 0;
        if (body.active !== undefined) vSet.active = body.active;
        const [afterV] = Object.keys(vSet).length
          ? await tx.update(schema.productVariants).set(vSet).where(eq(schema.productVariants.id, id)).returning()
          : [beforeV];

        const invChanged = body.stockPhysical !== undefined || body.stockMin !== undefined;
        if (invChanged) {
          await tx.update(schema.inventory).set({ physical: nextPhysical, minQuantity: nextMin, updatedAt: new Date() }).where(eq(schema.inventory.id, inv.id));
          await tx.insert(schema.inventoryMovements).values({
            id: randomUUID(), variantId: id, type: "ajuste",
            quantity: Math.abs(nextPhysical - inv.physical),
            physicalBefore: inv.physical, physicalAfter: nextPhysical,
            reservedBefore: reserved, reservedAfter: reserved,
            reason: "Ajuste pelo painel", userId: actorId,
          });
        }

        const history: any[] = [];
        if (body.priceCents !== undefined && beforeV.priceCents !== (afterV as any).priceCents) {
          history.push({ productId: beforeV.productId, actorUserId: actorId, actorLabel, field: "variant.priceCents", beforeValue: { variantId: id, sku: beforeV.sku, priceCents: beforeV.priceCents }, afterValue: { variantId: id, sku: beforeV.sku, priceCents: (afterV as any).priceCents } });
        }
        if (body.promoPriceCents !== undefined && beforeV.promoPriceCents !== (afterV as any).promoPriceCents) {
          history.push({ productId: beforeV.productId, actorUserId: actorId, actorLabel, field: "variant.promoPriceCents", beforeValue: { variantId: id, promoPriceCents: beforeV.promoPriceCents }, afterValue: { variantId: id, promoPriceCents: (afterV as any).promoPriceCents } });
        }
        if (invChanged) {
          history.push({ productId: beforeV.productId, actorUserId: actorId, actorLabel, field: "variant.stock", beforeValue: { variantId: id, physical: inv.physical, minQuantity: inv.minQuantity, reserved }, afterValue: { variantId: id, physical: nextPhysical, minQuantity: nextMin, reserved } });
        }
        await appendProductHistory(tx as any, history);

        await tx.insert(schema.auditLogs).values({
          actorUserId: actorId,
          action: invChanged ? "variant.stock_price.updated" : "variant.updated",
          entity: "product_variants",
          entityId: id,
          after: { variant: vSet, stock: invChanged ? { physical: nextPhysical, minQuantity: nextMin, reserved } : undefined },
        } as any);

        return { variant: afterV };
      });
      reply.send(result);
    } catch (err: any) {
      const domain = domainError(err);
      if (domain) {
        return reply.status(domain.status).send({ error: { code: domain.code, message: domain.message || "Falha ao atualizar variante." } });
      }
      request.log.error({ err }, "erro nao-dominio sanitizado");
      return reply.status(500).send({ error: { code: "internal_error", message: "Erro interno" } });
    }
  });

  app.get("/api/admin/inventory/movements", { preHandler: [A, adminGuard("inventory","read")] }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const limit = Math.min(200, Math.max(1, Number(q.limit ?? 100) || 100));
    const query = db
      .select()
      .from(schema.inventoryMovements)
      .orderBy(desc(schema.inventoryMovements.createdAt))
      .$dynamic();
    if (q.variantId) {
      query.where(eq(schema.inventoryMovements.variantId, q.variantId));
    }
    const rows = await query.limit(limit);
    reply.send({ items: rows });
  });

  // ---------------------------------------------------------------- Expedição e rastreio
  app.post("/api/admin/orders/:id/shipment", { preHandler: [A, adminGuard("orders","update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as {
      carrier?: string;
      trackingCode?: string;
      estimatedDays?: number;
      shippingCents?: number;
      status?: string;
      description?: string;
    };
    if (!body?.carrier) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Transportadora é obrigatória" } });
      return;
    }
    // Expedição e mudança de status na MESMA transação: registrar a etiqueta
    // sem mover o pedido (ou mover sem etiqueta) deixava o painel mentindo
    // sobre o estado. Só vale a partir de preparando_envio (409 fora disso).
    const carrier = body.carrier;
    let shipment: typeof schema.shipments.$inferSelect | undefined;
    try {
      shipment = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(schema.shipments)
          .values({
            orderId: id,
            carrier,
            trackingCode: body.trackingCode ?? null,
            shippingCents: body.shippingCents ?? 0,
            estimatedDays: body.estimatedDays ?? null,
            shippedAt: new Date(),
          })
          .returning();
        await tx.insert(schema.shippingEvents).values({
          shipmentId: created!.id,
          status: body.status ?? "enviado",
          description: body.description ?? "Objeto postado",
        });
        await transitionOrderInTx(tx as unknown as Db, {
          orderId: id,
          to: "enviado",
          reason: `Expedição registrada (${carrier})`,
          actorUserId: actorOf(request) ?? undefined,
          actorLabel: (request as any).user?.email ?? undefined,
        });
        return created;
      });
    } catch (err: any) {
      const domain = domainError(err);
      if (domain) {
        reply.status(domain.status);
        reply.send({ error: { code: domain.code, message: domain.message || "Falha ao registrar a expedição." } });
        return;
      }
      request.log.error({ err }, "erro nao-dominio sanitizado");
      reply.status(500);
      reply.send({ error: { code: "internal_error", message: "Erro interno" } });
      return;
    }
    await audit(request, "shipment.created", "shipments", shipment?.id);
    await audit(request, "order.transition", "orders", id);
    reply.status(201);
    reply.send({ shipment });
  });

  // NF-e manual (PED-06): anexa chave/URL da nota emitida fora do sistema.
  app.patch("/api/admin/orders/:id/invoice", { preHandler: [A, adminGuard("orders", "update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { invoiceKey?: unknown; invoiceUrl?: unknown };
    const set: Record<string, unknown> = {};
    if (body.invoiceKey !== undefined) {
      const key = String(body.invoiceKey ?? "").replace(/\D/g, "");
      if (key.length > 0 && key.length !== 44) {
        reply.status(400);
        return reply.send({ error: { code: "invalid_input", message: "Chave da NF-e deve ter 44 dígitos." } });
      }
      set.invoiceKey = key || null;
    }
    if (body.invoiceUrl !== undefined) {
      const url = String(body.invoiceUrl ?? "").trim();
      if (url && !/^https?:\/\//i.test(url)) {
        reply.status(400);
        return reply.send({ error: { code: "invalid_input", message: "URL da nota fiscal deve começar com http(s)://." } });
      }
      set.invoiceUrl = url || null;
    }
    if (Object.keys(set).length === 0) {
      reply.status(400);
      return reply.send({ error: { code: "invalid_input", message: "Informe a chave ou a URL da nota fiscal." } });
    }
    const [row] = await db.update(schema.orders).set({ ...(set as any), updatedAt: new Date() }).where(eq(schema.orders.id, id)).returning();
    if (!row) {
      reply.status(404);
      return reply.send({ error: { code: "not_found", message: "Pedido não encontrado." } });
    }
    await audit(request, "order.invoice_updated", "orders", id);
    reply.send({ order: { id: row.id, invoiceKey: (row as any).invoiceKey ?? null, invoiceUrl: (row as any).invoiceUrl ?? null } });
  });

  app.get("/api/admin/orders/:id/shipment", { preHandler: [A, adminGuard("orders","read")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const shipments = await db.select().from(schema.shipments).where(eq(schema.shipments.orderId, id));
    const events = shipments.length
      ? await db
          .select()
          .from(schema.shippingEvents)
          .where(eq(schema.shippingEvents.shipmentId, shipments[0]!.id))
          .orderBy(asc(schema.shippingEvents.createdAt))
      : [];
    reply.send({ shipment: shipments[0] ?? null, events });
  });

  /**
   * Detalhe do pedido: itens, cliente (dados pessoais mascarados), pagamento,
   * histórico interno de status e eventos de expedição. A mesma aba responde
   * "por que este pedido está parado?" sem abrir o banco.
   */
  app.get("/api/admin/orders/:id", { preHandler: [A, adminGuard("orders","read")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, id)).limit(1);
    if (!order) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Pedido não encontrado" } });
      return;
    }
    const [customer] = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, order.customerId))
      .limit(1);
    const [items, history, shipmentRows, paymentRows] = await Promise.all([
      db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, id)).orderBy(asc(schema.orderItems.sku)),
      db
        .select()
        .from(schema.orderStatusHistory)
        .where(eq(schema.orderStatusHistory.orderId, id))
        .orderBy(asc(schema.orderStatusHistory.createdAt)),
      db.select().from(schema.shipments).where(eq(schema.shipments.orderId, id)).orderBy(asc(schema.shipments.createdAt)),
      db.select().from(schema.payments).where(eq(schema.payments.orderId, id)).orderBy(desc(schema.payments.createdAt)).limit(1),
    ]);
    const shipment = shipmentRows[shipmentRows.length - 1] ?? null;
    const shipmentEvents = shipment
      ? await db
          .select()
          .from(schema.shippingEvents)
          .where(eq(schema.shippingEvents.shipmentId, shipment.id))
          .orderBy(asc(schema.shippingEvents.createdAt))
      : [];
    // Foto de cada item da separação: variante → produto → primeira imagem.
    let itemsWithImage: Array<(typeof items)[number] & { imageUrl: string | null }> = items.map((i) => ({
      ...i,
      imageUrl: null,
    }));
    if (items.length > 0) {
      const variants = await db
        .select({ id: schema.productVariants.id, productId: schema.productVariants.productId })
        .from(schema.productVariants)
        .where(inArray(schema.productVariants.id, items.map((i) => i.variantId)));
      const productIdByVariant = new Map(variants.map((v) => [v.id, v.productId]));
      const productIds = [...new Set(variants.map((v) => v.productId))];
      const images = productIds.length
        ? await db
            .select({ productId: schema.productImages.productId, url: schema.productImages.url, position: schema.productImages.position })
            .from(schema.productImages)
            .where(inArray(schema.productImages.productId, productIds))
            .orderBy(asc(schema.productImages.position))
        : [];
      const imageByProduct = new Map<string, string>();
      for (const img of images) {
        if (!imageByProduct.has(img.productId)) imageByProduct.set(img.productId, img.url);
      }
      itemsWithImage = items.map((i) => {
        const productId = productIdByVariant.get(i.variantId);
        return { ...i, imageUrl: (productId && imageByProduct.get(productId)) || null };
      });
    }
    const payment = paymentRows[0];
    const allowed = ORDER_TRANSITIONS[order.status as OrderStatus] ?? [];
    reply.send({
      order: {
        ...order,
        customerName: customer?.name ?? "Cliente",
        customerEmail: customer?.email ?? "",
      },
      customer: customer
        ? {
            id: customer.id,
            name: customer.name,
            email: customer.email,
            cpf: maskCpf(customer.cpf),
            phone: maskPhone(customer.phone),
          }
        : null,
      items: itemsWithImage,
      history,
      shipment,
      shipmentEvents,
      payment: payment
        ? {
            id: payment.id,
            provider: payment.provider,
            method: payment.method,
            status: payment.status,
            amountCents: payment.amountCents,
            capturedAt: payment.capturedAt,
            createdAt: payment.createdAt,
          }
        : null,
      allowedTransitions: allowed,
    });
  });

  // ---------------------------------------------------------------- Clientes (LGPD)
  // Exportação do titular (download JSON): dados cadastrais sem passwordHash,
  // endereços, pedidos+itens, avaliações, perguntas, notificações dos pedidos
  // e metadados do avatar/fotos (bytes nunca entram no JSON).
  // LGPD: exclusão/anonimização NÃO implementada — aguarda decisão de retenção fiscal do dono.
  app.get("/api/admin/customers/:id/export", { preHandler: [A, adminGuard("customers","read")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [customer] = await db
      .select({
        id: schema.customers.id,
        name: schema.customers.name,
        email: schema.customers.email,
        cpf: schema.customers.cpf,
        phone: schema.customers.phone,
        bornAt: schema.customers.bornAt,
        ageVerifiedAt: schema.customers.ageVerifiedAt,
        passwordChangedAt: schema.customers.passwordChangedAt,
        notes: schema.customers.notes,
        createdAt: schema.customers.createdAt,
      })
      .from(schema.customers)
      .where(eq(schema.customers.id, id))
      .limit(1);
    if (!customer) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Cliente não encontrado" } });
      return;
    }
    const [addresses, orderRows, reviews, questions, avatarRows] = await Promise.all([
      db.select().from(schema.customerAddresses).where(eq(schema.customerAddresses.customerId, id)),
      db
        .select({
          id: schema.orders.id,
          number: schema.orders.number,
          status: schema.orders.status,
          subtotalCents: schema.orders.subtotalCents,
          discountCents: schema.orders.discountCents,
          shippingCents: schema.orders.shippingCents,
          totalCents: schema.orders.totalCents,
          couponCode: schema.orders.couponCode,
          paymentMethod: schema.orders.paymentMethod,
          addressJson: schema.orders.addressJson,
          customerNotes: schema.orders.customerNotes,
          invoiceKey: schema.orders.invoiceKey,
          invoiceUrl: schema.orders.invoiceUrl,
          termsVersion: schema.orders.termsVersion,
          termsAcceptedAt: schema.orders.termsAcceptedAt,
          createdAt: schema.orders.createdAt,
          updatedAt: schema.orders.updatedAt,
        })
        .from(schema.orders)
        .where(eq(schema.orders.customerId, id))
        .orderBy(desc(schema.orders.createdAt)),
      db
        .select({
          id: schema.productReviews.id,
          productId: schema.productReviews.productId,
          orderId: schema.productReviews.orderId,
          rating: schema.productReviews.rating,
          title: schema.productReviews.title,
          body: schema.productReviews.body,
          recommended: schema.productReviews.recommended,
          photoMime: schema.productReviews.photoMime,
          status: schema.productReviews.status,
          createdAt: schema.productReviews.createdAt,
          moderatedAt: schema.productReviews.moderatedAt,
        })
        .from(schema.productReviews)
        .where(eq(schema.productReviews.customerId, id))
        .orderBy(desc(schema.productReviews.createdAt)),
      db
        .select({
          id: schema.productQuestions.id,
          productId: schema.productQuestions.productId,
          question: schema.productQuestions.question,
          answer: schema.productQuestions.answer,
          answeredAt: schema.productQuestions.answeredAt,
          status: schema.productQuestions.status,
          createdAt: schema.productQuestions.createdAt,
          moderatedAt: schema.productQuestions.moderatedAt,
        })
        .from(schema.productQuestions)
        .where(eq(schema.productQuestions.customerId, id))
        .orderBy(desc(schema.productQuestions.createdAt)),
      db
        .select({ mime: schema.customerAvatars.mime, sizeBytes: schema.customerAvatars.sizeBytes, createdAt: schema.customerAvatars.createdAt })
        .from(schema.customerAvatars)
        .where(eq(schema.customerAvatars.customerId, id))
        .limit(1),
    ]);
    const items = orderRows.length
      ? await db.select().from(schema.orderItems).where(inArray(schema.orderItems.orderId, orderRows.map((o) => o.id)))
      : [];
    const itemsByOrder = new Map<string, Array<(typeof items)[number]>>();
    for (const item of items) {
      const list = itemsByOrder.get(item.orderId) ?? [];
      list.push(item);
      itemsByOrder.set(item.orderId, list);
    }
    // notifications não tem FK de cliente: o vínculo é o nº do pedido no body
    // (mesmo padrão do dedup em services/customer-notifications.ts).
    const likeLiteral = (value: string): string => value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
    const notifications = orderRows.length
      ? await db
          .select({
            id: schema.notifications.id,
            kind: schema.notifications.kind,
            title: schema.notifications.title,
            body: schema.notifications.body,
            severity: schema.notifications.severity,
            readAt: schema.notifications.readAt,
            createdAt: schema.notifications.createdAt,
          })
          .from(schema.notifications)
          .where(or(...orderRows.map((o) => like(schema.notifications.body, `%${likeLiteral(o.number)}%`))))
          .orderBy(desc(schema.notifications.createdAt))
      : [];
    await audit(request, "customer.exported", "customers", id);
    reply.header("Content-Type", "application/json");
    reply.header("Content-Disposition", `attachment; filename="customer-${id}-export.json"`);
    reply.header("Cache-Control", "no-store");
    reply.send({
      exportedAt: new Date().toISOString(),
      customer,
      addresses,
      orders: orderRows.map((order) => ({ ...order, items: itemsByOrder.get(order.id) ?? [] })),
      reviews,
      questions,
      notifications,
      avatar: avatarRows[0] ?? null,
      notes: [
        "passwordHash nunca é exportado.",
        "Bytes do avatar e das fotos de avaliação são omitidos (apenas mime/tamanho).",
        "Exclusão/anonimização ainda não implementada (decisão de retenção pendente).",
      ],
    });
  });

  // ---------------------------------------------------------------- Atendimento
  app.get("/api/admin/tickets", { preHandler: [A, adminGuard("customers","read")] }, async (_request, reply) => {
    const rows = await db
      .select()
      .from(schema.supportTickets)
      .orderBy(desc(schema.supportTickets.createdAt))
      .limit(200);
    reply.send({ items: rows });
  });

  app.patch("/api/admin/tickets/:id", { preHandler: [A, adminGuard("customers","update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { status?: string };
    const [row] = await db
      .update(schema.supportTickets)
      .set({ status: body.status ?? "aberto" })
      .where(eq(schema.supportTickets.id, id))
      .returning();
    if (!row) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Chamado não encontrado" } });
      return;
    }
    await audit(request, "ticket.updated", "support_tickets", id);
    reply.send({ ticket: row });
  });

  // ---------------------------------------------------------------- Configurações comerciais
  app.get("/api/admin/settings", { preHandler: [A, adminGuard("settings","read")] }, async (_request, reply) => {
    const rows = await db.select().from(schema.systemSettings);
    reply.send({
      items: rows.map((r) => ({ key: r.key, value: r.value, updatedAt: r.updatedAt })),
    });
  });

  app.put("/api/admin/settings/:key", { preHandler: [A, adminGuard("settings","update")] }, async (request, reply) => {
    const { key } = request.params as { key: string };
    const body = request.body as { value?: unknown };
    if (body?.value === undefined) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "value é obrigatório" } });
      return;
    }
    const [row] = await db
      .insert(schema.systemSettings)
      .values({ key, value: body.value as Record<string, unknown> })
      .onConflictDoUpdate({ target: schema.systemSettings.key, set: { value: body.value as Record<string, unknown>, updatedAt: new Date() } })
      .returning();
    // Fonte única do desconto PIX: o painel de provedores é ESPELHO. Gravar
    // aqui espelha o valor em todos os provedores para as duas telas do
    // painel nunca discordarem do valor que o checkout cobra.
    if (key === "commercial") {
      const value = body.value as Record<string, unknown> | null;
      if (value && typeof value === "object" && value.pix_discount_percent !== undefined) {
        await syncPixDiscountToGateways(db, normalizePixPercent(value.pix_discount_percent));
      }
    }
    await audit(request, "settings.updated", "system_settings", key);
    await notifyStoreRevalidate(["/"]);
    reply.send({ setting: row });
  });

  // ---------------------------------------------------------------- Gateways de pagamento
  app.get("/api/admin/gateways", { preHandler: [A, adminGuard("settings", "read")] }, async (_request, reply) => {
    const rows = await db.select().from(schema.gatewayConfigs).orderBy(asc(schema.gatewayConfigs.provider));
    // Fonte única do desconto PIX: a tela de Recebimentos mostra o valor
    // anunciado em "Dados da loja", nunca um número divergente guardado
    // por provedor.
    const commercial = await getCommercialSettings(db);
    const pixDiscountPercent = normalizePixPercent(commercial.pix_discount_percent);
    reply.send({
      items: rows.map((r) => ({
        id: r.id,
        provider: r.provider,
        enabled: r.enabled,
        isDefault: r.isDefault,
        methods: r.methods,
        captureAfterReview: r.captureAfterReview,
        require3ds: r.require3ds,
        pixDiscountPercent,
        hasCredentials: Boolean(r.credentialsEncrypted),
        updatedAt: r.updatedAt,
      })),
    });
  });

  // Saúde das integrações (ADM-06): gateway, e-mail e frete num relance —
  // o endpoint só respondeu porque o banco está de pé; o resto é diagnóstico.
  app.get("/api/admin/integrations/health", { preHandler: [A, adminGuard("settings", "read")] }, async (_request, reply) => {
    const enabledRows = await db
      .select({ provider: schema.gatewayConfigs.provider })
      .from(schema.gatewayConfigs)
      .where(eq(schema.gatewayConfigs.enabled, true));
    const enabledProviders = enabledRows.map((r) => r.provider);
    const credentialFailures = enabledProviders
      .map((provider) => ({ provider, reason: getCredentialFailure(provider) }))
      .filter((f): f is { provider: string; reason: string } => Boolean(f.reason));
    const emailOk = mailConfigured(config);
    const shippingTokenConfigured = Boolean(config.MELHOR_ENVIO_TOKEN?.trim());
    // Falha de provedor com diagnóstico (backlog aceite): evento de pagamento
    // em dead-letter = falha permanente já registrada (lastError no banco);
    // webhook de frete com erro e ainda não aplicado = pendente de reconciliar.
    // Sem este bloco a falha só aparecia abrindo o banco.
    const [[deadLetterRow], [shippingFailRow]] = await Promise.all([
      db
        .select({ n: count() })
        .from(schema.paymentEvents)
        .where(eq(schema.paymentEvents.deadLetter, true)),
      db
        .select({ n: count() })
        .from(schema.shippingWebhookEvents)
        .where(and(isNull(schema.shippingWebhookEvents.processedAt), isNotNull(schema.shippingWebhookEvents.lastError))),
    ]);
    const deadLetterEvents = Number(deadLetterRow?.n ?? 0);
    const failedShippingEvents = Number(shippingFailRow?.n ?? 0);
    reply.send({
      generatedAt: new Date().toISOString(),
      integrations: {
        database: { status: "ok", detail: "Banco respondendo a esta requisição" },
        gateway: {
          status: credentialFailures.length > 0 || deadLetterEvents > 0 ? "unhealthy" : "ok",
          detail:
            (credentialFailures.length > 0
              ? `${credentialFailures.length} provedor(es) com credencial ilegível`
              : enabledProviders.length > 0
                ? "Provedores habilitados carregados"
                : "Nenhum provedor habilitado") +
            (deadLetterEvents > 0
              ? ` · ${deadLetterEvents} evento(s) de webhook em dead-letter (falha permanente — ver pedidos afetados)`
              : ""),
          enabledProviders,
          registeredAdapters: listAdapters().map((a) => a.provider),
          credentialFailures,
          deadLetterEvents,
        },
        email: {
          status: emailOk ? "ok" : "unhealthy",
          detail: emailOk ? "Resend configurado" : "RESEND_API_KEY ausente — e-mails transacionais não saem",
        },
        shipping: {
          status: shippingTokenConfigured && failedShippingEvents === 0 ? "ok" : "degraded",
          detail:
            (shippingTokenConfigured ? "Melhor Envio configurado" : "Sem token do Melhor Envio — tabela interna de frete") +
            (failedShippingEvents > 0
              ? ` · ${failedShippingEvents} evento(s) de webhook de frete com erro pendente`
              : ""),
          failedWebhookEvents: failedShippingEvents,
        },
      },
    });
  });

  app.put("/api/admin/gateways/:provider", { preHandler: [A, adminGuard("settings", "update")] }, async (request, reply) => {
    const { provider } = request.params as { provider: string };
    const allowed = new Set(["mercadopago", "pagbank", "cielo"]);
    // PAG-01: gateway genérico (qualquer outro provedor HTTP configurado pelo
    // lojista) entra pelo mesmo caminho — credenciais cifradas em
    // credentialsEncrypted, carregado como GenericPaymentAdapter no boot.
    // "sandbox" nunca é criável pelo painel (só existe na suíte de testes).
    const isGenericProvider =
      provider !== "sandbox" && /^[a-z][a-z0-9_-]{1,30}$/.test(provider);
    if (!allowed.has(provider) && !isGenericProvider) {
      return reply.status(400).send({ error: { code: "invalid_provider", message: "Provedor inválido." } });
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    const existing = await db.select().from(schema.gatewayConfigs).where(eq(schema.gatewayConfigs.provider, provider)).limit(1);
    const prev = existing[0];

    const patch: Record<string, unknown> = { provider, updatedAt: new Date(), updatedByUserId: actorOf(request) };
    if (body.enabled !== undefined) patch.enabled = Boolean(body.enabled);
    if (body.isDefault !== undefined) patch.isDefault = Boolean(body.isDefault);
    if (body.methods !== undefined && Array.isArray(body.methods)) patch.methods = body.methods;
    if (body.captureAfterReview !== undefined) patch.captureAfterReview = Boolean(body.captureAfterReview);
    if (body.require3ds !== undefined) patch.require3ds = Boolean(body.require3ds);
    if (body.pixDiscountPercent !== undefined) patch.pixDiscountPercent = normalizePixPercent(body.pixDiscountPercent);

    // Credenciais: strings são aparadas; número/booleano viram texto e
    // objeto/array (mapeamentos do gateway genérico) são serializados em
    // JSON — o loader lê tudo como Record<string,string> após decifrar.
    let cleanedCreds: Record<string, string> | null = null;
    if (body.credentials && typeof body.credentials === "object" && !Array.isArray(body.credentials)) {
      const cleaned: Record<string, string> = {};
      for (const [k, v] of Object.entries(body.credentials as Record<string, unknown>)) {
        if (typeof v === "string" && v.trim()) cleaned[k] = v.trim();
        else if (typeof v === "number" || typeof v === "boolean") cleaned[k] = String(v);
        else if (v && typeof v === "object") {
          const serialized = JSON.stringify(v);
          if (serialized.length <= 10000) cleaned[k] = serialized;
        }
      }
      if (Object.keys(cleaned).length > 0) cleanedCreds = cleaned;
    }

    // Gateway genérico: habilitar (ou gravar credenciais) exige o essencial
    // válido — baseUrl bem-formada, apiKey e métodos conhecidos (PAG-01).
    // Sem isso o loader nem registra o adapter; melhor recusar na escrita.
    if (!allowed.has(provider)) {
      let effectiveCreds: Record<string, string> = cleanedCreds ?? {};
      if (!cleanedCreds && prev?.credentialsEncrypted) {
        try {
          effectiveCreds = decryptCredentials(prev as never);
        } catch {
          effectiveCreds = {};
        }
      }
      const willBeEnabled = Boolean(patch.enabled ?? prev?.enabled ?? false);
      if (willBeEnabled || Object.keys(effectiveCreds).length > 0) {
        const rawMethods = (patch.methods ?? prev?.methods ?? ["pix", "cartao", "boleto"]) as unknown;
        const methods = Array.isArray(rawMethods)
          ? rawMethods.map(String).filter((m) => m === "pix" || m === "cartao" || m === "boleto")
          : [];
        const parsed = GenericGatewayConfigSchema.safeParse({
          provider,
          baseUrl: effectiveCreds.baseUrl ?? "",
          apiKey: effectiveCreds.apiKey ?? effectiveCreds.token ?? "",
          accountId: effectiveCreds.accountId,
          webhookSecret: effectiveCreds.webhookSecret,
          webhookSignatureHeader: effectiveCreds.webhookSignatureHeader,
          createPaymentPath: effectiveCreds.createPaymentPath,
          capturePath: effectiveCreds.capturePath,
          refundPath: effectiveCreds.refundPath,
          queryPath: effectiveCreds.queryPath,
          queryByOrderPath: effectiveCreds.queryByOrderPath,
          methods,
        });
        if (!parsed.success) {
          return reply.status(400).send({
            error: {
              code: "invalid_gateway_config",
              message: "Configuração do gateway genérico inválida (baseUrl, apiKey e métodos são obrigatórios para habilitar).",
              details: parsed.error.flatten(),
            },
          });
        }
      }
    }

    if (cleanedCreds) {
      patch.credentialsEncrypted = encryptCredentials(cleanedCreds);
      clearCredentialFailure(provider);
    }

    // Se este virar default, remove default dos outros
    if (patch.isDefault === true) {
      await db.update(schema.gatewayConfigs).set({ isDefault: false }).where(sql`${schema.gatewayConfigs.provider} <> ${provider}`);
    }

    const [row] = prev
      ? await db.update(schema.gatewayConfigs).set(patch).where(eq(schema.gatewayConfigs.provider, provider)).returning()
      : await db
          .insert(schema.gatewayConfigs)
          .values({
            id: randomUUID(),
            provider,
            enabled: Boolean(patch.enabled ?? false),
            isDefault: Boolean(patch.isDefault ?? false),
            methods: (patch.methods as unknown) ?? ["pix", "cartao", "boleto"],
            captureAfterReview: Boolean(patch.captureAfterReview ?? false),
            require3ds: Boolean(patch.require3ds ?? false),
            pixDiscountPercent: Number(patch.pixDiscountPercent ?? 0),
            credentialsEncrypted: (patch.credentialsEncrypted as string | null) ?? null,
            updatedByUserId: actorOf(request),
          } as never)
          .returning();

    // Fonte única do desconto PIX: alterar aqui grava em "Dados da loja"
    // (system_settings.commercial) e o valor passa a valer no checkout e na
    // vitrine. As duas telas do painel mostram sempre o mesmo número.
    if (body.pixDiscountPercent !== undefined) {
      await syncPixDiscountToSettings(db, normalizePixPercent(body.pixDiscountPercent));
    }

    await audit(request, "gateway.updated", "gateway_configs", row?.id ?? provider);
    try {
      await initAdapters(db);
    } catch {
      // best-effort refresh
    }
    reply.send({
      gateway: row
        ? {
            id: row.id,
            provider: row.provider,
            enabled: row.enabled,
            isDefault: row.isDefault,
            methods: row.methods,
            captureAfterReview: row.captureAfterReview,
            require3ds: row.require3ds,
            pixDiscountPercent: row.pixDiscountPercent,
            hasCredentials: Boolean(row.credentialsEncrypted),
            updatedAt: row.updatedAt,
          }
        : null,
    });
  });

  // ---------------------------------------------------------------- Estorno (PAG-04)
  app.post("/api/admin/payments/:id/refund", { preHandler: [A, adminGuard("payments", "update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { amountCents?: unknown; reason?: unknown };
    const actor = (request as any).user as { sub?: string; email?: string } | undefined;
    try {
      const result = await refundPayment(db, {
        paymentId: id,
        amountCents: typeof body.amountCents === "number" ? body.amountCents : undefined,
        reason: String(body.reason ?? ""),
        actorUserId: actor?.sub ?? null,
        actorLabel: actor?.email ?? null,
        ip: request.ip ?? null,
      });
      reply.send({
        refund: result.refund,
        paymentStatus: result.paymentStatus,
        refundedCents: result.refundedCents,
        orderStatus: result.orderStatus,
      });
    } catch (e) {
      if (e instanceof RefundError) {
        reply.status(e.status).send({ error: { code: e.code, message: e.message } });
        return;
      }
      throw e;
    }
  });

  // ---------------------------------------------------------------- Auditoria e relatórios
  app.get("/api/admin/audit", { preHandler: [A, adminGuard("audit","read")] }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const limit = Math.min(300, Math.max(1, Number(q.limit ?? 100) || 100));
    const from = q.from ? new Date(q.from) : undefined;
    const to = q.to ? new Date(q.to) : undefined;
    const result = await listAudit(db, {
      entity: q.entity?.trim() || undefined,
      entityId: q.entityId?.trim() || undefined,
      actorUserId: q.actorUserId?.trim() || undefined,
      actorLabel: q.actorLabel?.trim() || undefined,
      action: q.action?.trim() || undefined,
      from: from && !Number.isNaN(from.getTime()) ? from : undefined,
      to: to && !Number.isNaN(to.getTime()) ? to : undefined,
      cursor: q.cursor?.trim() || undefined,
      limit,
    });
    reply.send({
      items: result.items,
      total: result.total,
      limit: result.limit,
      nextCursor: result.nextCursor,
    });
  });

  app.get("/api/admin/reports", { preHandler: [A, adminGuard("reports","read")] }, async (_request, reply) => {
    const [sales, products, lowStock, tickets, chargebacks] = await Promise.all([
      db
        .select({
          day: schema.dailyMetrics.day,
          created: schema.dailyMetrics.ordersCreated,
          approved: schema.dailyMetrics.ordersApproved,
          gross: schema.dailyMetrics.grossCents,
          refunded: schema.dailyMetrics.refundedCents,
        })
        .from(schema.dailyMetrics)
        .orderBy(desc(schema.dailyMetrics.day))
        .limit(30),
      db.select({ count: sql`count(*)::int` }).from(schema.products).where(eq(schema.products.published, true)),
      db
        .select({
          variantId: schema.inventory.variantId,
          physical: schema.inventory.physical,
          reserved: schema.inventory.reserved,
          minQuantity: schema.inventory.minQuantity,
        })
        .from(schema.inventory)
        .where(sql`${schema.inventory.physical} - ${schema.inventory.reserved} <= ${schema.inventory.minQuantity}`),
      db.select({ count: sql`count(*)::int` }).from(schema.supportTickets).where(eq(schema.supportTickets.status, "aberto")),
      db.select({ count: sql`count(*)::int` }).from(schema.chargebacks),
    ]);

    const topVariants = await db.execute(sql`
      SELECT pv.sku AS sku, pv.name AS name, sum(oi.quantity)::int AS sold
      FROM order_items oi
      JOIN product_variants pv ON pv.id = oi.variant_id
      JOIN orders o ON o.id = oi.order_id
      WHERE o.status NOT IN ('cancelado', 'reembolsado')
      GROUP BY pv.sku, pv.name
      ORDER BY sold DESC
      LIMIT 10
    `);

    reply.send({
      sales,
      publishedProducts: Number(products[0]?.count ?? 0),
      lowStock,
      openTickets: Number(tickets[0]?.count ?? 0),
      chargebacks: Number(chargebacks[0]?.count ?? 0),
      topProducts: (topVariants as { rows: unknown[] }).rows,
    });
  });

  /**
   * Relatório operacional com período explícito: vendas do período, produtos
   * mais vendidos, meios de pagamento, estoque parado (90 dias sem venda),
   * conteúdo incompleto e margem (só para papéis autorizados a ver custo).
   *
   * Todo número vem do banco. Dia comercial é o de São Paulo (America/Sao_Paulo),
   * não o UTC do servidor.
   */
  app.get("/api/admin/reports/overview", { preHandler: [A, adminGuard("reports","read")] }, async (request, reply) => {
    const SP_TZ = "America/Sao_Paulo";
    const PAID = ["pagamento_aprovado", "separacao", "preparando_envio", "enviado", "entregue", "em_disputa"] as const;
    const PAID_SQL = PAID.map((s) => `'${s}'`).join(", ");
    const DAY_MS = 24 * 60 * 60 * 1000;

    const dayKey = (d: Date): string =>
      new Intl.DateTimeFormat("en-CA", { timeZone: SP_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
    const isDay = (v: string | undefined): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));
    const invalid = (msg: string) => {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: msg } });
    };

    const q = request.query as Record<string, string | undefined>;
    const todayKey = dayKey(new Date());
    const toKey = isDay(q.to) ? q.to : todayKey;
    const defaultFrom = new Date(`${toKey}T12:00:00Z`);
    defaultFrom.setUTCDate(defaultFrom.getUTCDate() - 29);
    const fromKey = isDay(q.from) ? q.from : defaultFrom.toISOString().slice(0, 10);
    if (fromKey > toKey) return invalid("Período inválido: 'from' é depois de 'to'.");
    // Fronteiras do dia comercial de São Paulo (UTC−3, sem horário de verão).
    const from = new Date(`${fromKey}T00:00:00-03:00`);
    const toExclusive = new Date(`${toKey}T00:00:00-03:00`);
    toExclusive.setUTCDate(toExclusive.getUTCDate() + 1);
    const spanDays = Math.round((toExclusive.getTime() - from.getTime()) / DAY_MS);
    if (spanDays > 366) return invalid("Período máximo: 366 dias.");

    const paidInPeriod = and(
      inArray(schema.orders.status, [...PAID]),
      gte(schema.orders.createdAt, from),
      lt(schema.orders.createdAt, toExclusive),
    );

    const [paidOrders, refundRows, topProductRows, outOfStockRow, lowStockRow, deadCount, deadList, publishedRows, marginRows, abandonedAgg, abandonedList] =
      await Promise.all([
        db
          .select({
            totalCents: schema.orders.totalCents,
            discountCents: schema.orders.discountCents,
            shippingCents: schema.orders.shippingCents,
            paymentMethod: schema.orders.paymentMethod,
            createdAt: schema.orders.createdAt,
          })
          .from(schema.orders)
          .where(paidInPeriod),
        db
          .select({ amountCents: schema.refunds.amountCents })
          .from(schema.refunds)
          .where(and(gte(schema.refunds.createdAt, from), lt(schema.refunds.createdAt, toExclusive))),
        db
          .select({
            name: schema.orderItems.name,
            sku: schema.orderItems.sku,
            qty: sql<number>`sum(${schema.orderItems.quantity})`,
            revenueCents: sql<number>`sum(${schema.orderItems.totalCents})`,
          })
          .from(schema.orderItems)
          .innerJoin(schema.orders, eq(schema.orders.id, schema.orderItems.orderId))
          .where(paidInPeriod)
          .groupBy(schema.orderItems.name, schema.orderItems.sku)
          .orderBy(sql`sum(${schema.orderItems.quantity}) desc`)
          .limit(10),
        db
          .select({ n: sql<number>`count(*)` })
          .from(schema.inventory)
          .where(sql`${schema.inventory.physical} - ${schema.inventory.reserved} <= 0`),
        db
          .select({ n: sql<number>`count(*)` })
          .from(schema.inventory)
          .where(
            sql`${schema.inventory.physical} - ${schema.inventory.reserved} > 0
              and ${schema.inventory.physical} - ${schema.inventory.reserved} <= ${schema.inventory.minQuantity}`,
          ),
        db.execute(sql`
          SELECT count(*)::int AS n
          FROM product_variants pv
          JOIN products p ON p.id = pv.product_id
          JOIN inventory inv ON inv.variant_id = pv.id
          WHERE pv.active = true AND inv.physical - inv.reserved > 0
            AND NOT EXISTS (
              SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi.order_id
              WHERE oi.variant_id = pv.id AND o.status IN (${sql.raw(PAID_SQL)})
                AND o.created_at >= now() - interval '90 days'
            )`),
        db.execute(sql`
          SELECT pv.sku AS sku, pv.name AS variant, p.name AS product,
                 inv.physical - inv.reserved AS available,
                 (SELECT max(o.created_at) FROM order_items oi JOIN orders o ON o.id = oi.order_id
                  WHERE oi.variant_id = pv.id AND o.status IN (${sql.raw(PAID_SQL)})) AS last_sold_at
          FROM product_variants pv
          JOIN products p ON p.id = pv.product_id
          JOIN inventory inv ON inv.variant_id = pv.id
          WHERE pv.active = true AND inv.physical - inv.reserved > 0
            AND NOT EXISTS (
              SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi.order_id
              WHERE oi.variant_id = pv.id AND o.status IN (${sql.raw(PAID_SQL)})
                AND o.created_at >= now() - interval '90 days'
            )
          ORDER BY inv.physical - inv.reserved DESC
          LIMIT 20`),
        db.execute(sql`
          SELECT p.name AS name, p.slug AS slug,
            NOT EXISTS (SELECT 1 FROM product_images img WHERE img.product_id = p.id) AS no_image,
            (coalesce(p.description, '') = '' AND coalesce(p.short_description, '') = '') AS no_description,
            NOT EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id AND pv.weight_grams > 0) AS no_weight
          FROM products p
          WHERE p.published = true`),
        db.execute(sql`
          SELECT
            coalesce(sum(oi.total_cents), 0)::int AS revenue,
            coalesce(sum(oi.total_cents) FILTER (WHERE p.cost_cents IS NOT NULL), 0)::int AS covered_revenue,
            coalesce(sum(oi.quantity * p.cost_cents) FILTER (WHERE p.cost_cents IS NOT NULL), 0)::int AS cost,
            count(*) FILTER (WHERE p.cost_cents IS NULL)::int AS items_without_cost
          FROM order_items oi
          JOIN orders o ON o.id = oi.order_id
          LEFT JOIN product_variants pv ON pv.id = oi.variant_id
          LEFT JOIN products p ON p.id = pv.product_id
          WHERE o.status IN (${sql.raw(PAID_SQL)}) AND o.created_at >= ${from.toISOString()}::timestamptz AND o.created_at < ${toExclusive.toISOString()}::timestamptz`),
        // Carrinhos abandonados (ADM-03/CAR-06): cliente com itens, parado há
        // 1h+ e sem pedido depois — mesmo recorte do job de lembrete, sem a
        // exigência de newsletter (relatório interno não envia nada).
        db.execute(sql`
          SELECT count(*)::int AS n,
                 coalesce(sum(s.total_cents), 0)::int AS value_cents,
                 count(*) FILTER (WHERE s.reminder_1h_at IS NOT NULL)::int AS reminded_1h,
                 count(*) FILTER (WHERE s.reminder_24h_at IS NOT NULL)::int AS reminded_24h
          FROM (
            SELECT c.id, c.reminder_1h_at, c.reminder_24h_at,
                   coalesce(sum(coalesce(pv.promo_price_cents, pv.price_cents) * ci.quantity), 0)::int AS total_cents
            FROM carts c
            JOIN cart_items ci ON ci.cart_id = c.id
            JOIN product_variants pv ON pv.id = ci.variant_id
            WHERE c.customer_id IS NOT NULL
              AND c.updated_at <= now() - interval '1 hour'
              AND NOT EXISTS (
                SELECT 1 FROM orders o WHERE o.customer_id = c.customer_id AND o.created_at >= c.updated_at
              )
            GROUP BY c.id
          ) s`),
        db.execute(sql`
          SELECT c.id AS cart_id, c.updated_at, c.reminder_1h_at, c.reminder_24h_at,
                 cu.name AS customer_name, cu.email AS customer_email,
                 coalesce(sum(ci.quantity), 0)::int AS items_count,
                 coalesce(sum(coalesce(pv.promo_price_cents, pv.price_cents) * ci.quantity), 0)::int AS total_cents
          FROM carts c
          JOIN customers cu ON cu.id = c.customer_id
          JOIN cart_items ci ON ci.cart_id = c.id
          JOIN product_variants pv ON pv.id = ci.variant_id
          WHERE c.customer_id IS NOT NULL
            AND c.updated_at <= now() - interval '1 hour'
            AND NOT EXISTS (
              SELECT 1 FROM orders o WHERE o.customer_id = c.customer_id AND o.created_at >= c.updated_at
            )
          GROUP BY c.id, cu.id
          ORDER BY c.updated_at DESC
          LIMIT 20`),
      ]);

    const rowsOf = (result: unknown): Array<Record<string, unknown>> =>
      (Array.isArray(result) ? result : ((result as { rows?: Array<Record<string, unknown>> })?.rows ?? [])) as Array<
        Record<string, unknown>
      >;
    const num = (v: unknown): number => Number(v ?? 0);

    // Série diária no calendário de São Paulo, preenchendo dias sem venda.
    const byDay = new Map<string, { cents: number; orders: number }>();
    for (let t = from.getTime(); t < toExclusive.getTime(); t += DAY_MS) {
      byDay.set(dayKey(new Date(t + 12 * 60 * 60 * 1000)), { cents: 0, orders: 0 });
    }
    let grossCents = 0;
    let discountCents = 0;
    let shippingCents = 0;
    const byMethod = new Map<string, { orders: number; cents: number }>();
    for (const row of paidOrders) {
      grossCents += row.totalCents;
      discountCents += row.discountCents;
      shippingCents += row.shippingCents;
      const key = dayKey(new Date(row.createdAt));
      const bucket = byDay.get(key);
      if (bucket) {
        bucket.cents += row.totalCents;
        bucket.orders += 1;
      }
      const method = row.paymentMethod ?? "não informado";
      const m = byMethod.get(method) ?? { orders: 0, cents: 0 };
      m.orders += 1;
      m.cents += row.totalCents;
      byMethod.set(method, m);
    }
    const refundCents = refundRows.reduce((acc, r) => acc + r.amountCents, 0);
    const orderCount = paidOrders.length;

    const published = rowsOf(publishedRows);
    const content = {
      published: published.length,
      noImage: published.filter((r) => r.no_image === true || r.no_image === "t").length,
      noDescription: published.filter((r) => r.no_description === true || r.no_description === "t").length,
      noWeight: published.filter((r) => r.no_weight === true || r.no_weight === "t").length,
      sample: published
        .filter((r) => r.no_image === true || r.no_image === "t" || r.no_description === true || r.no_description === "t" || r.no_weight === true || r.no_weight === "t")
        .slice(0, 10)
        .map((r) => ({
          name: String(r.name),
          slug: String(r.slug),
          missing: [
            r.no_image === true || r.no_image === "t" ? "foto" : null,
            r.no_description === true || r.no_description === "t" ? "descrição" : null,
            r.no_weight === true || r.no_weight === "t" ? "peso" : null,
          ].filter(Boolean),
        })),
    };

    const role = normalizeRole(((request as any).user?.role as string | undefined) ?? null);
    const marginRow = rowsOf(marginRows)[0] ?? {};
    const canSeeMargin = canSeeCost(role);
    const margin = canSeeMargin
      ? {
          revenueCents: num(marginRow.revenue),
          coveredRevenueCents: num(marginRow.covered_revenue),
          costCents: num(marginRow.cost),
          marginCents: num(marginRow.covered_revenue) - num(marginRow.cost),
          marginPercent:
            num(marginRow.covered_revenue) > 0
              ? Math.round(((num(marginRow.covered_revenue) - num(marginRow.cost)) / num(marginRow.covered_revenue)) * 1000) / 10
              : null,
          itemsWithoutCost: num(marginRow.items_without_cost),
        }
      : null;

    reply.send({
      generatedAt: new Date().toISOString(),
      timezone: SP_TZ,
      period: { from: fromKey, to: toKey },
      sales: {
        grossCents,
        discountCents,
        shippingCents,
        refundCents,
        netCents: grossCents - refundCents,
        orderCount,
        averageTicketCents: orderCount > 0 ? Math.round(grossCents / orderCount) : 0,
        daily: [...byDay.entries()].map(([date, v]) => ({ date, ...v })),
        byPaymentMethod: [...byMethod.entries()].map(([method, v]) => ({ method, ...v })),
      },
      topProducts: topProductRows.map((p) => ({
        name: p.name,
        sku: p.sku,
        qty: num(p.qty),
        revenueCents: num(p.revenueCents),
      })),
      stock: {
        outOfStockVariants: num(outOfStockRow[0]?.n),
        lowStockVariants: num(lowStockRow[0]?.n),
        deadStockDays: 90,
        deadStockCount: num(rowsOf(deadCount)[0]?.n),
        deadStock: rowsOf(deadList).map((r) => ({
          sku: String(r.sku),
          variant: String(r.variant),
          product: String(r.product),
          available: num(r.available),
          lastSoldAt: r.last_sold_at ? new Date(String(r.last_sold_at)).toISOString() : null,
        })),
      },
      content,
      margin,
      abandonedCarts: {
        count: num(rowsOf(abandonedAgg)[0]?.n),
        valueCents: num(rowsOf(abandonedAgg)[0]?.value_cents),
        reminded1h: num(rowsOf(abandonedAgg)[0]?.reminded_1h),
        reminded24h: num(rowsOf(abandonedAgg)[0]?.reminded_24h),
        recent: rowsOf(abandonedList).map((r) => ({
          cartId: String(r.cart_id),
          customerName: String(r.customer_name),
          customerEmail: String(r.customer_email),
          itemsCount: num(r.items_count),
          totalCents: num(r.total_cents),
          updatedAt: r.updated_at ? new Date(String(r.updated_at)).toISOString() : null,
          reminder1hAt: r.reminder_1h_at ? new Date(String(r.reminder_1h_at)).toISOString() : null,
          reminder24hAt: r.reminder_24h_at ? new Date(String(r.reminder_24h_at)).toISOString() : null,
        })),
      },
    });
  });

  // ------------------------------------------------------------------- Antifraude
  app.get("/api/admin/fraud/assessments", { preHandler: [A, adminGuard("fraud", "read")] }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const limit = Math.min(200, Math.max(1, Number(q.limit ?? 100) || 100));
    const level = (q.level ?? "").trim();
    const rows = await db.select({
      assessment: schema.fraudAssessments,
      orderNumber: schema.orders.number,
      orderStatus: schema.orders.status,
      orderTotalCents: schema.orders.totalCents,
      customerName: schema.customers.name,
      customerEmail: schema.customers.email,
    })
      .from(schema.fraudAssessments)
      .leftJoin(schema.orders, eq(schema.fraudAssessments.orderId, schema.orders.id))
      .leftJoin(schema.customers, eq((schema.orders as any).customerId, schema.customers.id))
      .orderBy(desc(schema.fraudAssessments.createdAt))
      .limit(limit);
    const items = level ? rows.filter((r) => r.assessment.level === level) : rows;
    reply.send({ items });
  });

  app.post("/api/admin/fraud/assessments/:id/review", { preHandler: [A, adminGuard("fraud", "update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { action?: string; note?: string; applyOrderTransition?: boolean };
    const action = String(body.action ?? "").trim(); // approve | reject | hold
    if (!["approve", "reject", "hold"].includes(action)) {
      return reply.status(400).send({ error: { code: "invalid_input", message: "action deve ser approve, reject ou hold" } });
    }
    const found = await db.select().from(schema.fraudAssessments).where(eq(schema.fraudAssessments.id, id)).limit(1);
    const assessment = found[0];
    if (!assessment) return reply.status(404).send({ error: { code: "not_found", message: "Avaliação não encontrada" } });

    const actorId = actorOf(request);
    await db.update(schema.fraudAssessments).set({
      reviewedByUserId: actorId,
      reviewNote: body.note ? String(body.note).slice(0, 2000) : assessment.reviewNote,
      autoDecision: false,
    }).where(eq(schema.fraudAssessments.id, id));

    await db.insert(schema.fraudReviewEvents).values({
      id: randomUUID(),
      assessmentId: id,
      action,
      note: body.note ? String(body.note) : null,
      reviewerId: actorId,
      createdAt: new Date(),
    } as never);

    let orderTransition: { attempted: boolean; to?: string; ok?: boolean; reason?: string } = { attempted: false };
    if (body.applyOrderTransition !== false && assessment.orderId) {
      const orderRows = await db.select().from(schema.orders).where(eq(schema.orders.id, assessment.orderId)).limit(1);
      const order = orderRows[0];
      if (order) {
        const to = action === "approve" ? "pagamento_aprovado" : action === "reject" ? "cancelado" : null;
        // "Pago" é FATO FINANCEIRO: aprovar o antifraude NÃO cria pagamento.
        // O pedido só entra em `pagamento_aprovado` quando o gateway já
        // confirmou o pagamento (o webhook de aprovação deixa o pedido em
        // `em_analise_antifraude` justamente para a decisão humana).
        if (to === "pagamento_aprovado") {
          const payRows = await db
            .select()
            .from(schema.payments)
            .where(eq(schema.payments.orderId, order.id))
            .limit(1);
          const payment = payRows[0];
          if (!payment || payment.status !== "aprovado") {
            orderTransition = {
              attempted: true,
              to,
              ok: false,
              reason: payment
                ? `pagamento em '${payment.status}' — o provedor ainda não confirmou o pagamento`
                : "pedido sem pagamento registrado",
            };
            await audit(request, "fraud.reviewed_without_payment", "orders", order.id);
          }
        }
        if (to && canTransition(order.status as OrderStatus, to as OrderStatus) && orderTransition.ok !== false) {
          try {
            await transitionOrder(db, {
              orderId: order.id,
              to: to as OrderStatus,
              reason: `Revisão antifraude: ${action}${body.note ? ` — ${String(body.note).slice(0, 120)}` : ""}`,
              actorUserId: actorId ?? undefined,
              actorLabel: (request as any).user?.email ?? "admin",
              ip: request.ip,
            });
            orderTransition = { attempted: true, to, ok: true };
          } catch (e) {
            const domain = domainError(e);
            if (!domain) request.log.error({ err: e }, "erro nao-dominio sanitizado");
            orderTransition = { attempted: true, to, ok: false, reason: domain?.message || "falha" };
          }
        } else if (to && orderTransition.ok !== false) {
          orderTransition = { attempted: true, to, ok: false, reason: `transição inválida de ${order.status} para ${to}` };
        }
      }
    }

    await audit(request, "fraud.reviewed", "fraud_assessments", id);
    reply.send({ ok: true, orderTransition });
  });

  app.get("/api/admin/fraud/rules", { preHandler: [A, adminGuard("fraud", "read")] }, async (_request, reply) => {
    const rows = await db.select().from(schema.fraudRules).orderBy(asc(schema.fraudRules.key));
    reply.send({ items: rows });
  });

  app.put("/api/admin/fraud/rules/:key", { preHandler: [A, adminGuard("fraud", "update")] }, async (request, reply) => {
    const { key } = request.params as { key: string };
    const body = (request.body ?? {}) as { name?: string; enabled?: boolean; weight?: number; threshold?: number | null; action?: string };
    if (!key || key.length > 60) return reply.status(400).send({ error: { code: "invalid_input", message: "key inválida" } });
    const [row] = await db
      .insert(schema.fraudRules)
      .values({
        id: randomUUID(),
        key,
        name: String(body.name ?? key),
        enabled: body.enabled !== false,
        weight: Math.max(0, Math.min(100, Math.round(Number(body.weight ?? 10)))),
        threshold: body.threshold == null ? null : Math.round(Number(body.threshold)),
        action: String(body.action ?? "soma"),
        updatedAt: new Date(),
      } as never)
      .onConflictDoUpdate({
        target: schema.fraudRules.key,
        set: {
          name: body.name !== undefined ? String(body.name) : sql`${schema.fraudRules.name}`,
          enabled: body.enabled !== undefined ? Boolean(body.enabled) : sql`${schema.fraudRules.enabled}`,
          weight: body.weight !== undefined ? Math.max(0, Math.min(100, Math.round(Number(body.weight)))) : sql`${schema.fraudRules.weight}`,
          threshold: body.threshold !== undefined ? (body.threshold == null ? null : Math.round(Number(body.threshold))) : sql`${schema.fraudRules.threshold}`,
          action: body.action !== undefined ? String(body.action) : sql`${schema.fraudRules.action}`,
          updatedAt: new Date(),
        },
      })
      .returning();
    await audit(request, "fraud.rule_upserted", "fraud_rules", row?.id ?? key);
    reply.send({ rule: row });
  });

  app.get("/api/admin/fraud/watchlist", { preHandler: [A, adminGuard("fraud", "read")] }, async (_request, reply) => {
    const rows = await db.select().from(schema.watchlist).orderBy(desc(schema.watchlist.createdAt));
    reply.send({ items: rows });
  });

  app.post("/api/admin/fraud/watchlist", { preHandler: [A, adminGuard("fraud", "update")] }, async (request, reply) => {
    const body = (request.body ?? {}) as { kind?: string; value?: string; reason?: string; expiresAt?: string | null };
    const kind = String(body.kind ?? "").trim().toLowerCase();
    const value = String(body.value ?? "").trim().toLowerCase();
    const reason = String(body.reason ?? "").trim();
    if (!["email", "cpf", "ip", "phone", "device"].includes(kind)) return reply.status(400).send({ error: { code: "invalid_input", message: "kind inválido (email, cpf, ip, phone, device)" } });
    if (!value) return reply.status(400).send({ error: { code: "invalid_input", message: "value é obrigatório" } });
    if (reason.length < 3) return reply.status(400).send({ error: { code: "invalid_input", message: "reason é obrigatório (mín. 3 caracteres)" } });
    const [row] = await db
      .insert(schema.watchlist)
      .values({
        id: randomUUID(),
        kind,
        value,
        reason,
        addedByUserId: actorOf(request),
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        createdAt: new Date(),
      } as never)
      .onConflictDoNothing()
      .returning();
    await audit(request, "fraud.watchlist_added", "watchlist", row?.id ?? `${kind}:${value}`);
    reply.status(201).send({ item: row ?? { kind, value, reason, duplicate: true } });
  });

  app.delete("/api/admin/fraud/watchlist/:id", { preHandler: [A, adminGuard("fraud", "update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await db.delete(schema.watchlist).where(eq(schema.watchlist.id, id));
    await audit(request, "fraud.watchlist_removed", "watchlist", id);
    reply.send({ ok: true });
  });

  // ------------------------------------------------------------------- Chargebacks
  app.get("/api/admin/chargebacks", { preHandler: [A, adminGuard("chargebacks", "read")] }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const status = (q.status ?? "").trim() || undefined;
    // ?due=7d é o filtro do cartão "Chargebacks com prazo próximo" do painel.
    const dueSoon = q.due === "7d";
    const items = await listChargebacks(db, { status, dueSoon });
    reply.send({ items });
  });

  app.get("/api/admin/chargebacks/:id", { preHandler: [A, adminGuard("chargebacks", "read")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      const detail = await getChargebackWithEvidence(db, id);
      reply.send(detail);
    } catch (e) {
      const domain = domainError(e);
      if (domain) {
        return reply.status(domain.status).send({ error: { code: domain.code, message: domain.message || "Chargeback não encontrado" } });
      }
      request.log.error({ err: e }, "erro nao-dominio sanitizado");
      return reply.status(500).send({ error: { code: "internal_error", message: "Erro interno" } });
    }
  });

  app.patch("/api/admin/chargebacks/:id", { preHandler: [A, adminGuard("chargebacks", "update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { status?: string; note?: string };
    const status = String(body.status ?? "").trim();
    if (!status) return reply.status(400).send({ error: { code: "invalid_input", message: "status é obrigatório" } });
    try {
      await updateChargebackStatus(db, {
        id,
        status,
        note: body.note ? String(body.note) : undefined,
        actorUserId: actorOf(request) ?? "",
        actorLabel: (request as any).user?.email ?? null,
        ip: request.ip,
      });
      const detail = await getChargebackWithEvidence(db, id);
      reply.send(detail);
    } catch (e) {
      const domain = domainError(e);
      if (domain) {
        return reply.status(domain.status).send({ error: { code: domain.code, message: domain.message || "Falha ao atualizar chargeback" } });
      }
      request.log.error({ err: e }, "erro nao-dominio sanitizado");
      return reply.status(500).send({ error: { code: "internal_error", message: "Erro interno" } });
    }
  });

  app.post("/api/admin/chargebacks/:id/evidence", { preHandler: [A, adminGuard("chargebacks", "update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { kind?: string; label?: string; content?: unknown; fileUrl?: string };
    const kind = String(body.kind ?? "documento").trim();
    const label = String(body.label ?? "").trim();
    if (!label) return reply.status(400).send({ error: { code: "invalid_input", message: "label é obrigatório" } });
    await addEvidence(db, {
      chargebackId: id,
      kind,
      label,
      content: body.content,
      fileUrl: body.fileUrl ? String(body.fileUrl) : undefined,
      actorUserId: actorOf(request) ?? "",
    });
    const detail = await getChargebackWithEvidence(db, id);
    reply.send(detail);
  });

  app.get("/api/admin/chargebacks/:id/export", { preHandler: [A, adminGuard("chargebacks", "read")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      const pdf = await exportEvidencePdf(db, id);
      reply.header("Content-Type", "application/pdf");
      reply.header("Content-Disposition", `attachment; filename="chargeback-${id}.pdf"`);
      return reply.send(pdf);
    } catch (e) {
      const domain = domainError(e);
      if (domain) {
        return reply.status(domain.status).send({ error: { code: domain.code, message: domain.message || "Falha ao exportar evidências" } });
      }
      request.log.error({ err: e }, "erro nao-dominio sanitizado");
      return reply.status(500).send({ error: { code: "internal_error", message: "Erro interno" } });
    }
  });

  // ------------------------------------------------------------------- Cupons
  type CouponInput = {
    code?: string;
    kind?: string;
    value?: number;
    minOrderCents?: number;
    maxUses?: number | null;
    startsAt?: string | null;
    endsAt?: string | null;
    active?: boolean;
  };

  function normalizeCouponCode(code: unknown): string {
    return String(code ?? "").trim().toUpperCase();
  }

  function validateCouponInput(input: CouponInput, partial = false): string | null {
    const kind = input.kind;
    const value = input.value;
    if (!partial || input.code !== undefined) {
      const code = normalizeCouponCode(input.code);
      if (code.length < 3 || code.length > 40) return "Código deve ter entre 3 e 40 caracteres.";
    }
    if (!partial || kind !== undefined) {
      if (!["percentual", "fixo", "frete"].includes(String(kind))) return "Tipo inválido (percentual, fixo, frete).";
    }
    if (!partial || value !== undefined) {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0) return "Valor inválido.";
      const k = String(kind ?? "");
      if (k === "percentual" && (n <= 0 || n > 100)) return "Percentual deve ser entre 1 e 100.";
      if (k === "fixo" && n <= 0) return "Valor fixo deve ser maior que zero (em centavos).";
      if (k === "frete" && n !== 0 && value !== undefined) {
        // frete ignora valor; aceita 0
      }
    }
    if (input.minOrderCents !== undefined && (!Number.isFinite(Number(input.minOrderCents)) || Number(input.minOrderCents) < 0)) {
      return "Pedido mínimo inválido.";
    }
    if (input.maxUses !== undefined && input.maxUses !== null) {
      if (!Number.isFinite(Number(input.maxUses)) || Number(input.maxUses) < 1) return "Máximo de usos inválido.";
    }
    return null;
  }

  app.get("/api/admin/coupons", { preHandler: [A, adminGuard("coupons", "read")] }, async (_request, reply) => {
    const rows = await db.select().from(schema.coupons).orderBy(desc(schema.coupons.code));
    reply.send({ items: rows });
  });

  app.post("/api/admin/coupons", { preHandler: [A, adminGuard("coupons", "create")] }, async (request, reply) => {
    const input = (request.body ?? {}) as CouponInput;
    const err = validateCouponInput(input, false);
    if (err) return reply.status(400).send({ error: { code: "invalid_input", message: err } });
    const code = normalizeCouponCode(input.code);
    const existing = await db.select({ id: schema.coupons.id }).from(schema.coupons).where(eq(schema.coupons.code, code)).limit(1);
    if (existing[0]) return reply.status(409).send({ error: { code: "conflict", message: "Código de cupom já existe." } });
    const kind = String(input.kind);
    const value = kind === "frete" ? 0 : Math.round(Number(input.value));
    const [row] = await db
      .insert(schema.coupons)
      .values({
        id: randomUUID(),
        code,
        kind,
        value,
        minOrderCents: Math.max(0, Math.round(Number(input.minOrderCents ?? 0))),
        maxUses: input.maxUses == null ? null : Math.max(1, Math.round(Number(input.maxUses))),
        startsAt: input.startsAt ? new Date(input.startsAt) : null,
        endsAt: input.endsAt ? new Date(input.endsAt) : null,
        active: input.active !== false,
      })
      .returning();
    await audit(request, "coupon.created", "coupons", row?.id ?? undefined);
    reply.status(201).send({ coupon: row });
  });

  app.patch("/api/admin/coupons/:id", { preHandler: [A, adminGuard("coupons", "update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const input = (request.body ?? {}) as CouponInput;
    const err = validateCouponInput(input, true);
    if (err) return reply.status(400).send({ error: { code: "invalid_input", message: err } });
    const found = await db.select().from(schema.coupons).where(eq(schema.coupons.id, id)).limit(1);
    const before = found[0];
    if (!before) return reply.status(404).send({ error: { code: "not_found", message: "Cupom não encontrado." } });
    const set: Record<string, unknown> = {};
    if (input.code !== undefined) {
      const code = normalizeCouponCode(input.code);
      if (code !== before.code) {
        const dup = await db.select({ id: schema.coupons.id }).from(schema.coupons).where(eq(schema.coupons.code, code)).limit(1);
        if (dup[0]) return reply.status(409).send({ error: { code: "conflict", message: "Código de cupom já existe." } });
        set.code = code;
      }
    }
    if (input.kind !== undefined) set.kind = String(input.kind);
    if (input.value !== undefined) set.value = String(set.kind ?? before.kind) === "frete" ? 0 : Math.round(Number(input.value));
    if (input.minOrderCents !== undefined) set.minOrderCents = Math.max(0, Math.round(Number(input.minOrderCents)));
    if (input.maxUses !== undefined) set.maxUses = input.maxUses == null ? null : Math.max(1, Math.round(Number(input.maxUses)));
    if (input.startsAt !== undefined) set.startsAt = input.startsAt ? new Date(input.startsAt) : null;
    if (input.endsAt !== undefined) set.endsAt = input.endsAt ? new Date(input.endsAt) : null;
    if (input.active !== undefined) set.active = Boolean(input.active);
    if (Object.keys(set).length === 0) return reply.send({ coupon: before });
    const [row] = await db.update(schema.coupons).set(set).where(eq(schema.coupons.id, id)).returning();
    await audit(request, "coupon.updated", "coupons", id);
    reply.send({ coupon: row });
  });

  app.delete("/api/admin/coupons/:id", { preHandler: [A, adminGuard("coupons", "delete")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const found = await db.select().from(schema.coupons).where(eq(schema.coupons.id, id)).limit(1);
    const before = found[0];
    if (!before) return reply.status(404).send({ error: { code: "not_found", message: "Cupom não encontrado." } });
    await db.delete(schema.coupons).where(eq(schema.coupons.id, id));
    await audit(request, "coupon.deleted", "coupons", id);
    reply.send({ ok: true });
  });
}
