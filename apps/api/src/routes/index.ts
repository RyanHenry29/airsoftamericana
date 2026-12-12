import type { FastifyInstance, FastifyRequest } from "fastify";
import { asc, and, count, desc, eq, gte, inArray, isNull, lt, ne, sql, sum } from "drizzle-orm";
import { z } from "zod";
import { hashPassword, verifyPasswordDetailed } from "../lib/crypto.js";
import { randomUUID } from "node:crypto";
import type { Db } from "../db/index.js";
import { auditLogs, brands, cartItems, carts, categories, chargebacks, coupons, customerAddresses, customerAvatars, customers, inventory, inventoryMovements, newsletterSubscribers, orders, paymentEvents, payments, productImages, products, productVariants, users } from "../db/schema.js";
import { authMiddleware, signJwt, verifyJwt, isCustomerTokenRevoked, isIssuedBeforePasswordChange } from "../middleware/auth.js";
import { csrfGuard, customerOriginGuard } from "../lib/csrf.js";
import { adminGuard, normalizeRole } from "../lib/rbac.js";
import { createSession, adminSessionCookieOptions, ADMIN_SESSION_COOKIE, hashToken, revokeAllUserSessions } from "../services/sessions.js";
import { acceptInvite } from "../services/invites.js";
import { isLocked, registerFailure, registerSuccess, lockoutKeys } from "../services/lockout.js";
import { outboxNotify, loginNewDeviceBody } from "../services/outbox.js";
import { sniffImageMime } from "../services/ai-assistant.js";
import { transcodeToWebp } from "../lib/image-transcode.js";
import { schema } from "../db/index.js";
import { appendProductHistory, canSeeCost } from "../services/product-history.js";
import { authRateLimit, adminLoginRateLimitRule, loginRateLimitRule, registerRateLimitRule, forgotRateLimitRule, couponRateLimitRule, checkoutRateLimitRule, newsletterRateLimitRule, shippingQuoteRateLimitRule, resetPasswordRateLimitRule, cartMutationRateLimitRule, reviewQuestionRateLimitRule, customerAccountRateLimitRule, avatarUploadRateLimitRule, logoutRateLimitRule } from "../middleware/authRateLimit.js";
import type { Config } from "../config.js";
import { registerSchema, loginSchema, adminCustomerSchema, checkoutSchema, cartItemSchema, orderStatusSchema, stockMovementSchema, productSchema, orderVolumeLimitsSchema, gatewayConfigSchema, chargebackStatusSchema, updateProfileSchema, savedAddressSchema, emailSchema, passwordSchema } from "@airsoft/shared";
import { createNotification, getRecentNotifications, markNotificationsRead, getUnreadCount, deleteNotification } from "../services/notifications.js";
import {
  consumePasswordReset,
  createPasswordReset,
  mailConfigured,
  MailNotConfiguredError,
  reportMailFailure,
  resetUrl,
  sendResetEmail,
} from "../services/password-reset.js";
import { handleCheckout } from "../services/checkout.js";
import { transitionOrder, getOrderDetailForCustomer } from "../services/orders.js";
import { createReview, listApprovedReviews, getReviewAggregate } from "../services/reviews.js";
import { createQuestion, listApprovedQuestions } from "../services/questions.js";
import { validateCoupon } from "../services/coupons.js";
import { escapeLike } from "../services/catalog.js";
import { resolveShippingOptions } from "../services/shipping/quote.js";
import { getFreeShippingFromCents } from "../services/settings.js";
import { canTransition, maskCpf, maskPhone, decodeHtmlEntities, getProductReadiness, reviewSchema, questionSchema, type OrderStatus } from "@airsoft/shared";
import { registerAdapter, type NormalizedWebhookEvent } from "../services/payments/types.js";
import { getAdapter } from "../services/payments/types.js";
import { adjustStock, adjustStockInTx } from "../services/inventory.js";
import { registerStorefrontRoutes } from "./storefront.js";
import { registerAdminRoutes } from "./admin.js";
import { registerAdminAiRoutes } from "./admin-ai.js";
import { registerMelhorEnvioAdminRoutes } from "./melhor-envio-admin.js";
import { registerUploadRoutes } from "./upload.js";
import { registerMfaRoutes } from "./mfa.js";
import { registerWebhookRoutes } from "./webhooks.js";
import { registerHealthDetailed } from "../metrics/healthz-detailed.js";

// Limite leve para leituras públicas (anti-scraping/DoS). Mesmo bucket das
// demais leituras públicas da loja. Não altera contratos.
const publicReadRateLimitRule = {
  scope: "store.publicRead",
  max: 180,
  windowMs: 60_000,
  blockMs: 60_000,
  message: "Muitas requisições em pouco tempo. Aguarde um minuto e tente de novo.",
} as const;

export interface ApiRoutesOptions {
  config: Config;
}

function publicCustomer(row: typeof customers.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    cpf: row.cpf,
    phone: row.phone,
    createdAt: row.createdAt,
  };
}

/**
 * Erro de dominio (AppError de badRequest/conflict/forbidden/notFound ou erro
 * simples com status+code proprios, ex.: convites): seguro para expor ao
 * cliente. Qualquer outro (Drizzle/PG, provider) pode vazar SQL/params
 * (CPF, e-mail, endereco) na message — nesses casos a rota responde 500
 * generico, sem details, e loga o erro internamente.
 */
function domainError(err: unknown): { status: number; code: string; message: string; details?: unknown } | null {
  if (!(err instanceof Error)) return null;
  const e = err as Error & { status?: unknown; code?: unknown; details?: unknown };
  if (typeof e.status !== "number" || e.status < 400 || e.status >= 500) return null;
  if (typeof e.code !== "string" || !e.code) return null;
  return { status: e.status, code: e.code, message: e.message, details: e.details };
}

/**
 * VisÃƒÂ£o administrativa do cliente: CPF e telefone MAScarados por padrÃƒÂ£o.
 * O valor completo nunca sai em listagem/detalhe do painel Ã¢â‚¬â€ sÃƒÂ³ o prÃƒÂ³prio
 * cliente vÃƒÂª o seu (publicCustomer nos endpoints de conta).
 */
function adminCustomer(row: typeof customers.$inferSelect) {
  return {
    ...publicCustomer(row),
    cpf: maskCpf(row.cpf),
    phone: maskPhone(row.phone),
  };
}

function customerToken(req: {
  headers: Record<string, string | undefined>;
  cookies?: Record<string, string>;
}): string | undefined {
  const auth = req.headers.authorization;
  if (auth?.startsWith("Bearer ")) return auth.slice(7);
  const cookies = (req as { cookies?: Record<string, string> }).cookies;
  if (cookies?.["aa_customer"]) return String(cookies["aa_customer"]);
  return undefined;
}

async function requireCustomer(req: {
  headers: Record<string, string | undefined>;
  cookies?: Record<string, string>;
}, db?: Db): Promise<{ id: string } | null> {
  const token = customerToken(req);
  if (!token) return null;
  try {
    const payload = await verifyJwt(token);
    if (payload.type !== "customer") return null;
    // Revogação pós-reset: token emitido antes de password_changed_at é
    // inválido (401 nos caminhos obrigatórios, guest no carrinho). O db
    // vem do chamador ou de request.server.db (padrão de dbOf em
    // middleware/auth.ts) — routes() grava app.db quando quem montou o
    // app não o fez. Sem db disponível, mantém o comportamento anterior.
    const resolvedDb = db ?? ((req as any).server?.db as Db | undefined);
    if (resolvedDb && (await isCustomerTokenRevoked(resolvedDb, payload))) return null;
    return { id: payload.sub };
  } catch {
    return null;
  }
}

async function getCart(db: Db, req: {
  cookies?: Record<string, string>;
  headers: Record<string, string | undefined>;
}) {
  const customer = await requireCustomer(req as never, db);
  let sessionKey = (req as { cookies?: Record<string, string> }).cookies?.["aa_cart"];
  if (customer) {
    const found = await db.select().from(carts).where(eq(carts.customerId, customer.id)).limit(1);
    if (found[0]) return { cart: found[0], customer };
  }
  if (sessionKey) {
    const found = await db.select().from(carts).where(eq(carts.sessionKey, sessionKey)).limit(1);
    if (found[0]) return { cart: found[0], customer };
  }
  sessionKey = randomUUID().replace(/-/g, "").slice(0, 32);
  const inserted = await db.insert(carts).values({ sessionKey, customerId: customer?.id ?? null }).returning();
  const cart = inserted[0]!;
  return { cart, customer, sessionKey };
}

async function cartView(db: Db, cartId: string) {
  const items = await db.select().from(cartItems).where(eq(cartItems.cartId, cartId));
  const view = [];
  let subtotalCents = 0;
  let ageRestricted = false;
  for (const item of items) {
    const variants = await db.select().from(productVariants).where(eq(productVariants.id, item.variantId)).limit(1);
    const variant = variants[0];
    if (!variant) continue;
    const availRows = await db.select().from(inventory).where(eq(inventory.variantId, variant.id)).limit(1);
    const inv = availRows[0];
    const available = inv ? inv.physical - inv.reserved : 0;
    const unitPriceCents = variant.promoPriceCents ?? variant.priceCents;
    const productRow = await db.select().from(products).where(eq(products.id, variant.productId)).limit(1);
    const product = productRow[0];
    let itemAgeRestricted = !!product?.ageRestricted;
    if (product?.categoryId) {
      const catRows = await db.select().from(categories).where(eq(categories.id, product.categoryId)).limit(1);
      if (catRows[0]?.ageRestricted) itemAgeRestricted = true;
    }
    if (itemAgeRestricted) ageRestricted = true;
    subtotalCents += unitPriceCents * item.quantity;
    // Foto principal no carrinho: linha sem imagem parece produto quebrado.
    const imgRows = product
      ? await db
          .select({ url: productImages.url, alt: productImages.alt })
          .from(productImages)
          .where(and(eq(productImages.productId, product.id), eq(productImages.kind, "image")))
          .orderBy(asc(productImages.position))
          .limit(1)
      : [];
    view.push({
      variantId: variant.id,
      sku: variant.sku,
      slug: product?.slug ?? variant.sku,
      name: variant.name,
      quantity: item.quantity,
      unitPriceCents,
      totalCents: unitPriceCents * item.quantity,
      available,
      ageRestricted: itemAgeRestricted,
      imageUrl: imgRows[0]?.url ?? null,
      imageAlt: imgRows[0]?.alt ?? product?.name ?? null,
    });
  }
  const cartRows = await db.select({ couponCode: carts.couponCode }).from(carts).where(eq(carts.id, cartId)).limit(1);
  return { items: view, subtotalCents, ageRestricted, coupon: cartRows[0]?.couponCode ?? null };
}

// Minimal routes Ã¢â‚¬â€ avoids Fastify method type issues by using reply.send() generically

/** E-mail mascarado Ã¢â‚¬â€ o log de auditoria nunca guarda o endereÃƒÂ§o completo. */
function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  if (!user || !domain) return "cliente";
  return `${user.slice(0, 1)}${"*".repeat(Math.max(3, user.length - 1))}@${domain}`;
}

type AuditEntry = {
  action: string;
  entity: string;
  entityId?: string | null;
  actorLabel?: string | null;
};

/**
 * Log de auditoria append-only (retensÃƒÂ£o 90 dias).
 * Falha de auditoria nÃƒÂ£o derruba o acesso Ã¢â‚¬â€ mas precisa aparecer no log do servidor.
 */
/**
 * Mapeia eventos de webhook para o status do pedido. Eventos de disputa
 * nÃƒÂ£o movem o pedido diretamente Ã¢â‚¬â€ a central de chargebacks cuida disso.
 */
function webhookTargetStatus(type: NormalizedWebhookEvent["type"]): OrderStatus | null {
  switch (type) {
    case "payment.approved": return "pagamento_aprovado";
    case "payment.recused": return "cancelado";
    case "payment.expired": return "cancelado";
    case "payment.refunded": return "reembolsado";
    default: return null;
  }
}

/**
 * Log de auditoria append-only (retensÃƒÂ£o 90 dias).
 * Falha de auditoria nÃƒÂ£o derruba o acesso Ã¢â‚¬â€ mas precisa aparecer no log do servidor.
 */
async function writeAudit(
  db: Db,
  request: FastifyRequest,
  entry: AuditEntry,
): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      actorLabel: entry.actorLabel ?? null,
      ip: request.ip,
      correlationId: randomUUID(),
    });
  } catch (error) {
    request.log.warn(
      { err: error, action: entry.action },
      "falha ao gravar log de auditoria",
    );
  }
}

export async function routes(app: FastifyInstance, config: Config, db: Db) {
  // db alcançável via request.server.db (requireCustomer/customerAuthMiddleware
  // resolvem o banco por aí quando o chamador não o passa).
  if (!(app as any).db) (app as any).db = db;
  // CSRF de cliente pela Origin (mutações autenticadas da loja). Registrado
  // também no runtime global (apps/api/index.ts); aqui cobre quem monta as
  // rotas diretamente. A guarda é pura/idempotente — rodar duas vezes não
  // muda o resultado.
  app.addHook("preHandler", (req) => customerOriginGuard(req as never, config));
  // CSRF do painel (mutações /api/admin): o bootstrap global já registra a
  // mesma guarda; registrar aqui fecha entrypoints que montem routes()
  // direto sem depender do bootstrap. Checagem pura — duplicar é inócuo.
  app.addHook("preHandler", csrfGuard);
  // Simple GET route
  // Diagnóstico de fumaça só fora de produção (endpoint público sem auth).
  if (config.NODE_ENV !== "production") {
    app.get("/api/test", async (request, reply) => {
      reply.send({ ok: true });
    });
  }

  registerStorefrontRoutes(app, db);
  registerAdminRoutes(app, db);
  registerAdminAiRoutes(app, db, config);
  registerMelhorEnvioAdminRoutes(app, db);
  registerUploadRoutes(app, db);
  // Registros completos num lugar só: quem monta só routes() não nasce sem
  // MFA/webhooks/health. Em produção, parser de corpo cru (assinatura de
  // webhook) e registerAuth onRequest seguem no bootstrap, antes daqui.
  registerMfaRoutes(app, db);
  await registerWebhookRoutes(app, db);
  await registerHealthDetailed(app, db);

  // ---------------------------------------------------------- Carrinho (cookie aa_cart)
  function setCartCookie(reply: { setCookie: (n: string, v: string, o: object) => void }, sessionKey: string) {
    reply.setCookie("aa_cart", sessionKey, {
      path: "/",
      httpOnly: true,
      sameSite: config.COOKIE_SAMESITE,
      secure: config.NODE_ENV === "production" || config.COOKIE_SAMESITE === "none",
      maxAge: 60 * 60 * 24 * 7,
    });
  }

  app.get("/api/cart", { preHandler: authRateLimit(cartMutationRateLimitRule) }, async (request, reply) => {
    const { cart, sessionKey } = await getCart(db, request as never);
    if (sessionKey) setCartCookie(reply as never, sessionKey);
    const view = await cartView(db, cart.id);
    reply.send(view);
  });

  app.post("/api/cart/items", { preHandler: authRateLimit(cartMutationRateLimitRule) }, async (request, reply) => {
    const parsed = cartItemSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Dados inválidos", details: parsed.error.flatten() } });
      return;
    }
    const { cart, sessionKey } = await getCart(db, request as never);
    const variants = await db.select().from(productVariants).where(eq(productVariants.id, parsed.data.variantId)).limit(1);
    if (!variants[0]) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Variante não encontrada" } });
      return;
    }
    const invRows = await db.select().from(inventory).where(eq(inventory.variantId, parsed.data.variantId)).limit(1);
    const inv = invRows[0];
    // Sem linha de inventory = disponível zero (mesma regra do checkout):
    // antes a variante entrava no carrinho com qualquer quantidade.
    const availableNow = inv ? inv.physical - inv.reserved : 0;
    if (parsed.data.quantity > availableNow) {
      reply.status(409);
      reply.send({ error: { code: "insufficient_stock", message: "Estoque insuficiente", available: availableNow } });
      return;
    }
    const existing = await db.select().from(cartItems).where(eq(cartItems.cartId, cart.id));
    const line = existing.find((i) => i.variantId === parsed.data.variantId);
    if (line) {
      await db.update(cartItems).set({ quantity: parsed.data.quantity }).where(eq(cartItems.id, line.id));
    } else {
      await db.insert(cartItems).values({ id: randomUUID(), cartId: cart.id, variantId: parsed.data.variantId, quantity: parsed.data.quantity });
    }
    if (sessionKey) setCartCookie(reply as never, sessionKey);
    reply.send(await cartView(db, cart.id));
  });

  app.patch("/api/cart/items/:variantId", { preHandler: authRateLimit(cartMutationRateLimitRule) }, async (request, reply) => {
    const { variantId } = request.params as { variantId: string };
    const body = (request.body ?? {}) as { quantity?: unknown };
    const quantity = Number(body.quantity);
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > 999) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Quantidade inválida" } });
      return;
    }
    const { cart, sessionKey } = await getCart(db, request as never);
    const existing = await db.select().from(cartItems).where(eq(cartItems.cartId, cart.id));
    const line = existing.find((i) => i.variantId === variantId);
    if (!line) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Item não está no carrinho" } });
      return;
    }
    if (quantity === 0) {
      await db.delete(cartItems).where(eq(cartItems.id, line.id));
    } else {
      const invRows = await db.select().from(inventory).where(eq(inventory.variantId, variantId)).limit(1);
      const inv = invRows[0];
      const availableNow = inv ? inv.physical - inv.reserved : 0;
      if (quantity > availableNow) {
        reply.status(409);
        reply.send({ error: { code: "insufficient_stock", message: "Estoque insuficiente", available: availableNow } });
        return;
      }
      await db.update(cartItems).set({ quantity }).where(eq(cartItems.id, line.id));
    }
    if (sessionKey) setCartCookie(reply as never, sessionKey);
    reply.send(await cartView(db, cart.id));
  });

  app.delete("/api/cart/items/:variantId", { preHandler: authRateLimit(cartMutationRateLimitRule) }, async (request, reply) => {
    const { variantId } = request.params as { variantId: string };
    const { cart } = await getCart(db, request as never);
    const existing = await db.select().from(cartItems).where(eq(cartItems.cartId, cart.id));
    const line = existing.find((i) => i.variantId === variantId);
    if (!line) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Item não está no carrinho" } });
      return;
    }
    await db.delete(cartItems).where(eq(cartItems.id, line.id));
    reply.send(await cartView(db, cart.id));
  });

  app.post("/api/cart/coupon", { preHandler: authRateLimit(couponRateLimitRule) }, async (request, reply) => {
    const { code } = (request.body ?? {}) as { code?: string };
    const safeCode = (code ?? "").trim().toUpperCase().slice(0, 40);
    const { cart } = await getCart(db, request as never);
    const view = await cartView(db, cart.id);
    const validation = await validateCoupon(db, { code: safeCode, subtotalCents: view.subtotalCents });
    if (!validation.valid) {
      reply.status(400);
      reply.send({ error: { code: "invalid_coupon", message: validation.message ?? "Cupom inválido" } });
      return;
    }
    await db.update(carts).set({ couponCode: safeCode }).where(eq(carts.id, cart.id));
    reply.send({ ...view, coupon: safeCode, discountCents: validation.discountCents });
  });

  app.delete("/api/cart/coupon", { preHandler: authRateLimit(cartMutationRateLimitRule) }, async (request, reply) => {
    const { cart } = await getCart(db, request as never);

    await db.update(carts).set({ couponCode: null }).where(eq(carts.id, cart.id));
    reply.send(await cartView(db, cart.id));
  });

  // ---------------------------------------------------------- Frete + cupom
  app.post("/api/shipping/quote", { preHandler: authRateLimit(shippingQuoteRateLimitRule) }, async (request, reply) => {
    const body = (request.body ?? {}) as { zip?: string; items?: { variantId: string; quantity: number }[]; subtotalCents?: number };
    const zip = (body.zip ?? "").replace(/\D/g, "");
    if (zip.length !== 8) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "CEP inválido" } });
      return;
    }
    // Subtotal e peso nascem SEMPRE do banco a partir dos itens — o
    // subtotalCents do corpo é ignorado (antes, um subtotal forjado
    // liberava frete grátis na cotação; o checkout recalcula, então era
    // vitrine mentirosa, mas a cotação não pode confiar no cliente).
    let subtotalCents = 0;
    let weight = 0;
    if (Array.isArray(body.items) && body.items.length) {
      for (const raw of body.items.slice(0, 50)) {
        if (!raw || typeof raw !== "object") continue;
        const item = raw as { variantId?: unknown; quantity?: unknown };
        if (typeof item.variantId !== "string" || !item.variantId) continue;
        const variantId = item.variantId;
        if (typeof item.quantity !== "number" || !Number.isInteger(item.quantity)) continue;
        const qty = Math.min(999, Math.max(0, item.quantity));
        if (qty === 0) continue;
        const rows = await db.select().from(productVariants).where(eq(productVariants.id, variantId)).limit(1);
        const v = rows[0];
        if (v) {
          subtotalCents += (v.promoPriceCents ?? v.priceCents) * qty;
          weight += v.weightGrams * qty;
        }
      }
    }
    // Regra de frete grÃƒÂ¡tis: uma fonte sÃƒÂ³ Ã¢â‚¬â€ settings.free_shipping_from_cents.
    const freeShippingFromCents = await getFreeShippingFromCents(db);
    const quote = await resolveShippingOptions(db, { zip, subtotalCents, totalWeightGrams: weight, freeShippingFromCents });
    reply.header("x-quote-fix", "2");
    reply.send({
      options: quote.options,
      freeShippingFromCents,
      source: quote.source,
      ...(quote.detail ? { detail: quote.detail } : {}),
    });
  });

  app.get("/api/coupons/validate", { preHandler: authRateLimit(couponRateLimitRule) }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const rawSubtotal = Number(q.subtotalCents ?? 0);
    const subtotalCents = Number.isFinite(rawSubtotal) ? Math.max(0, Math.floor(rawSubtotal)) : 0;
    const result = await validateCoupon(db, { code: q.code ?? "", subtotalCents });
    reply.send({
      ...result,
      discountCents: Number.isFinite(result.discountCents) ? Math.min(Math.max(0, result.discountCents), subtotalCents) : 0,
    });
  });

  // ---------------------------------------------------------- Checkout + pedidos cliente
  // ---------------------------------------------------------- Newsletter
  app.post("/api/newsletter", { preHandler: authRateLimit(newsletterRateLimitRule) }, async (request, reply) => {
    const body = (request.body ?? {}) as { email?: string; source?: string };
    const email = (body.email ?? "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email) || email.length > 254) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "E-mail inválido" } });
      return;
    }
    const source = (body.source ?? "homepage").slice(0, 40);
    await db
      .insert(newsletterSubscribers)
      .values({ email, source, consent: true })
      .onConflictDoNothing({ target: newsletterSubscribers.email });
    reply.status(201);
    reply.send({ success: true });
  });

  app.post("/api/checkout", { preHandler: authRateLimit(checkoutRateLimitRule) }, async (request, reply) => {
    const customer = await requireCustomer(request as never);
    const parsed = checkoutSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Dados invÃƒÂ¡lidos", details: parsed.error.flatten() } });
      return;
    }
    // CHK-01: visitante bem-formado (guest no payload) finaliza sem sessÃƒÂ£o; o
    // serviÃƒÂ§o resolve o cliente pelo e-mail e recusa e-mail de conta com senha.
    if (!customer && !parsed.data.guest) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "Entre na conta ou informe nome e e-mail para finalizar como visitante" } });
      return;
    }
    try {
      const result = await handleCheckout(db, parsed.data, {
        customerId: customer?.id ?? "",
        ip: request.ip,
        correlationId: request.id,
        config,
        idempotencyKey: (request.headers["idempotency-key"] as string | undefined)?.slice(0, 160),
      });
      reply.status(201);
      reply.send(result);
    } catch (err) {
      // Corrida no número do pedido (count+1 entre transações simultâneas):
      // unique orders_number_idx vira 409 tratável com retry, não 500 opaco.
      const haystack = `${err instanceof Error ? err.message : String(err)} ${(err as { cause?: { message?: string; code?: string } })?.cause?.message ?? ""} ${(err as { cause?: { code?: string } })?.cause?.code ?? ""} ${(err as { code?: string })?.code ?? ""}`;
      if (/23505|orders_number_idx|duplicate key/i.test(haystack)) {
        reply.status(409);
        reply.send({ error: { code: "order_conflict", message: "Muitas compras ao mesmo tempo — tente novamente em instantes." } });
        return;
      }
      const domain = domainError(err);
      if (domain) {
        reply.status(domain.status);
        reply.send({
          error: {
            code: domain.code,
            message: domain.message || "Erro interno",
            details: domain.details,
          },
        });
      } else {
        request.log.error({ err }, "checkout: erro nao-dominio sanitizado");
        reply.status(500);
        reply.send({ error: { code: "internal_error", message: "Erro interno" } });
      }
    }
  });

  // ---------------------------------------------------------- AvaliaÃƒÂ§ÃƒÂµes (PDP-04)
  app.get("/api/store/products/:slug/reviews", { preHandler: authRateLimit(publicReadRateLimitRule) }, async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const [prod] = await db.select({ id: schema.products.id }).from(schema.products).where(eq(schema.products.slug, slug)).limit(1);
    if (!prod) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Produto nÃƒÂ£o encontrado" } });
      return;
    }
    const [reviews, aggregate] = await Promise.all([listApprovedReviews(db, prod.id), getReviewAggregate(db, prod.id)]);
    reply.send({ reviews, average: aggregate.average, count: aggregate.count });
  });

  app.post("/api/store/products/:slug/reviews", { bodyLimit: 3 * 1024 * 1024, preHandler: authRateLimit(reviewQuestionRateLimitRule) }, async (request, reply) => {
    const customer = await requireCustomer(request as never);
    if (!customer) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "Entre para avaliar" } });
      return;
    }
    const parsed = reviewSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Dados invÃƒÂ¡lidos", details: parsed.error.flatten() } });
      return;
    }
    const { slug } = request.params as { slug: string };
    const [prod] = await db.select({ id: schema.products.id }).from(schema.products).where(eq(schema.products.slug, slug)).limit(1);
    if (!prod) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Produto nÃƒÂ£o encontrado" } });
      return;
    }
    // Foto opcional (base64 puro ou dataURL): decodificada máx. 2 MB, magic
    // bytes jpeg/png/webp e transcode para WebP 1280x1280 q82 antes de gravar.
    // Foto inválida é erro 400 da requisição (não derruba a avaliação sem foto).
    const REVIEW_PHOTO_MAX_BYTES = 2 * 1024 * 1024;
    let photoBuffer: Buffer | null = null;
    let photoMime: string | null = null;
    const rawPhoto = parsed.data.photo?.trim() ? parsed.data.photo : "";
    if (rawPhoto) {
      const b64 = rawPhoto.startsWith("data:") ? rawPhoto.slice(rawPhoto.indexOf(",") + 1) : rawPhoto;
      if (!b64 || b64.length > Math.ceil((REVIEW_PHOTO_MAX_BYTES * 4) / 3) + 1024) {
        reply.status(400);
        reply.send({ error: { code: "image_too_large", message: `Foto excede ${Math.round(REVIEW_PHOTO_MAX_BYTES / 1024)} KB.` } });
        return;
      }
      let buf: Buffer;
      try {
        buf = Buffer.from(b64, "base64");
      } catch {
        reply.status(400);
        reply.send({ error: { code: "image_invalid", message: "Foto em base64 inválida." } });
        return;
      }
      if (buf.length === 0 || buf.length > REVIEW_PHOTO_MAX_BYTES) {
        reply.status(400);
        reply.send({ error: { code: "image_too_large", message: `Foto excede ${Math.round(REVIEW_PHOTO_MAX_BYTES / 1024)} KB.` } });
        return;
      }
      if (!sniffImageMime(buf)) {
        reply.status(400);
        reply.send({ error: { code: "image_type", message: "Formato não suportado: envie JPEG, PNG ou WebP." } });
        return;
      }
      const transcoded = await transcodeToWebp(buf, { maxWidth: 1280, maxHeight: 1280, quality: 82 });
      photoBuffer = transcoded.buffer;
      photoMime = transcoded.mime;
    }
    try {
      const review = await createReview(db, {
        productId: prod.id,
        customerId: customer.id,
        rating: parsed.data.rating,
        title: parsed.data.title,
        body: parsed.data.body,
        recommended: parsed.data.recommended ?? null,
        photoBuffer,
        photoMime,
      });
      reply.status(201);
      // Nunca expor os bytes da foto no JSON — só a URL pública (após aprovação).
      reply.send({
        review: {
          id: review.id,
          status: review.status,
          recommended: review.recommended ?? null,
          hasPhoto: review.photoMime != null,
          photoUrl: review.photoMime != null ? `/api/store/reviews/${review.id}/photo` : null,
        },
      });
    } catch (err) {
      const domain = domainError(err);
      if (domain) {
        reply.status(domain.status);
        reply.send({ error: { code: domain.code, message: domain.message || "Erro interno" } });
      } else {
        request.log.error({ err }, "erro nao-dominio sanitizado");
        reply.status(500);
        reply.send({ error: { code: "internal_error", message: "Erro interno" } });
      }
    }
  });

  // Foto pública da avaliação: só com status aprovado (pendente/rejeitada = 404).
  app.get("/api/store/reviews/:reviewId/photo", { preHandler: authRateLimit(publicReadRateLimitRule) }, async (request, reply) => {
    const { reviewId } = request.params as { reviewId: string };
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reviewId)) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Foto da avaliação não encontrada" } });
      return;
    }
    const [row] = await db
      .select({ bytes: schema.productReviews.photoBytes, mime: schema.productReviews.photoMime })
      .from(schema.productReviews)
      .where(and(eq(schema.productReviews.id, reviewId), eq(schema.productReviews.status, "aprovado")))
      .limit(1);
    if (!row?.bytes || !row.mime) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Foto da avaliação não encontrada" } });
      return;
    }
    reply.header("cache-control", "public, max-age=86400");
    reply.header("x-content-type-options", "nosniff");
    reply.type(row.mime);
    reply.send(row.bytes);
  });

  // ---------------------------------------------------------- Perguntas (PDP-08)
  app.get("/api/store/products/:slug/questions", { preHandler: authRateLimit(publicReadRateLimitRule) }, async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const [prod] = await db.select({ id: schema.products.id }).from(schema.products).where(eq(schema.products.slug, slug)).limit(1);
    if (!prod) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Produto nÃƒÂ£o encontrado" } });
      return;
    }
    const questions = await listApprovedQuestions(db, prod.id);
    reply.send({ questions, count: questions.length });
  });

  app.post("/api/store/products/:slug/questions", { preHandler: authRateLimit(reviewQuestionRateLimitRule) }, async (request, reply) => {
    const customer = await requireCustomer(request as never);
    if (!customer) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "Entre para perguntar" } });
      return;
    }
    const parsed = questionSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Dados invÃƒÂ¡lidos", details: parsed.error.flatten() } });
      return;
    }
    const { slug } = request.params as { slug: string };
    const [prod] = await db.select({ id: schema.products.id }).from(schema.products).where(eq(schema.products.slug, slug)).limit(1);
    if (!prod) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Produto nÃƒÂ£o encontrado" } });
      return;
    }
    try {
      const question = await createQuestion(db, {
        productId: prod.id,
        customerId: customer.id,
        question: parsed.data.question,
      });
      reply.status(201);
      reply.send({ question: { id: question.id, status: question.status } });
    } catch (err) {
      const domain = domainError(err);
      if (domain) {
        reply.status(domain.status);
        reply.send({ error: { code: domain.code, message: domain.message || "Erro interno" } });
      } else {
        request.log.error({ err }, "erro nao-dominio sanitizado");
        reply.status(500);
        reply.send({ error: { code: "internal_error", message: "Erro interno" } });
      }
    }
  });

  app.get("/api/orders", { preHandler: authRateLimit(customerAccountRateLimitRule) }, async (request, reply) => {
    const customer = await requireCustomer(request as never);
    if (!customer) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "NÃƒÂ£o autenticado" } });
      return;
    }
    const rows = await db.select().from(orders).where(eq(orders.customerId, customer.id)).orderBy(desc(orders.createdAt));
    reply.send({ items: rows });
  });

  app.get("/api/orders/:number", { preHandler: authRateLimit(customerAccountRateLimitRule) }, async (request, reply) => {
    const customer = await requireCustomer(request as never);
    if (!customer) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "NÃƒÂ£o autenticado" } });
      return;
    }
    const { number } = request.params as { number: string };
    const found = await db.select().from(orders).where(eq(orders.number, number)).limit(1);
    const order = found[0];
    if (!order || order.customerId !== customer.id) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Pedido nÃƒÂ£o encontrado" } });
      return;
    }
    // ESPIAR/COMPRAR: pedido + itens com slug do produto e variantes ativas.
    const detail = await getOrderDetailForCustomer(db, { orderId: order.id, customerId: customer.id });
    // Pagamento do pedido: payload ÃƒÆ’Ã‚Â© o PIX copia-e-cola (ou o link do gateway)
    // ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â ÃƒÆ’Ã‚Â© o que o cliente precisa para pagar depois de criar o pedido.
    const payRows = await db.select().from(payments).where(eq(payments.orderId, order.id)).limit(1);
    const pay = payRows[0];
    reply.send({
      order: detail.order,
      items: detail.items,
      payment: pay
        ? {
            method: pay.method,
            provider: pay.provider,
            status: pay.status,
            payload: pay.payload ?? null,
            expiresAt: pay.expiresAt instanceof Date ? pay.expiresAt.toISOString() : (pay.expiresAt ?? null),
          }
        : null,
    });
  });

  // ---------------------------------------------------------- Auth cliente
  /**
   * SessÃƒÂ£o do cliente: cookie httpOnly, sem token no corpo da resposta.
   * Com maxAge (7 dias) o cookie persiste entre sessÃƒÂµes do navegador;
   * sem maxAge ele ÃƒÂ© cookie de sessÃƒÂ£o Ã¢â‚¬â€ some quando o navegador fecha
   * (remember=false no login).
   */
  const customerCookie = (maxAgeSeconds?: number) => ({
    path: "/",
    httpOnly: true,
    sameSite: config.COOKIE_SAMESITE,
    secure: config.NODE_ENV === "production" || config.COOKIE_SAMESITE === "none",
    ...(maxAgeSeconds !== undefined ? { maxAge: maxAgeSeconds } : {}),
  });

  app.post(
    "/api/auth/register",
    { preHandler: authRateLimit(registerRateLimitRule(config)) },
    async (request, reply) => {
      const parsed = registerSchema.safeParse(request.body);
      if (!parsed.success) {
        reply.status(400);
        reply.send({ error: { code: "invalid_input", message: "Dados invÃƒÂ¡lidos", details: parsed.error.flatten() } });
        return;
      }
      const { name, email, password, cpf, phone } = parsed.data;
      const cleanCpf = cpf ? cpf.replace(/\D/g, "") : null;
      if (cleanCpf && cleanCpf.length !== 11) {
        reply.status(400);
        reply.send({ error: { code: "invalid_input", message: "CPF deve conter 11 dÃƒÂ­gitos" } });
        return;
      }

      const existing = await db.select().from(customers).where(eq(customers.email, email)).limit(1);
      if (existing.length > 0) {
        await writeAudit(db, request, {
          action: "auth.register.duplicate",
          entity: "customer",
          actorLabel: maskEmail(email),
        });
        reply.status(409);
        reply.send({ error: { code: "email_taken", message: "E-mail jÃƒÂ¡ cadastrado. FaÃƒÂ§a login." } });
        return;
      }

      const passwordHash = await hashPassword(password);

      // Corrida de requisiÃƒÂ§ÃƒÂµes:ON CONFLICT evita 500 por e-mail duplicado.
      let inserted: (typeof customers.$inferSelect)[] = [];
      try {
        inserted = await db
          .insert(customers)
          .values({ name, email, passwordHash, cpf: cleanCpf, phone: phone || null })
          .onConflictDoNothing({ target: customers.email })
          .returning();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!message.includes("duplicate key")) throw error;
        inserted = [];
      }

      const customer = inserted[0];
      if (!customer) {
        await writeAudit(db, request, {
          action: "auth.register.duplicate",
          entity: "customer",
          actorLabel: maskEmail(email),
        });
        reply.status(409);
        reply.send({ error: { code: "email_taken", message: "E-mail jÃƒÂ¡ cadastrado. FaÃƒÂ§a login." } });
        return;
      }

      const token = await signJwt({ sub: customer.id, role: "customer", type: "customer" });
      reply.setCookie("aa_customer", token, customerCookie(60 * 60 * 24 * 7));
      await writeAudit(db, request, {
        action: "auth.register",
        entity: "customer",
        entityId: customer.id,
        actorLabel: maskEmail(email),
      });
      reply.status(201);
      reply.send({ customer: publicCustomer(customer) });
    },
  );

  // ---------------------------------------------------- Esqueci a senha (1/2)
  // Resposta genÃƒÂ©rica por desenho: o que o cliente vÃƒÂª nunca depende de o
  // e-mail existir (anti-enumeration). Sem chave de e-mail Ã¢â€ â€™ 503 rotulado,
  // afetando todo mundo igual Ã¢â‚¬â€ aÃƒÂ­ nÃƒÂ£o vaza nada.
  app.post(
    "/api/auth/forgot-password",
    { preHandler: authRateLimit(forgotRateLimitRule(config)) },
    async (request, reply) => {
      if (!mailConfigured(config)) {
        reply.status(503);
        reply.send({
          error: {
            code: "not_configured",
            message: new MailNotConfiguredError().message,
          },
        });
        return;
      }

      const body = request.body as { email?: unknown };
      const parsed = emailSchema.safeParse(body?.email);
      if (!parsed.success) {
        reply.status(400);
        reply.send({ error: { code: "invalid_input", message: "E-mail invÃƒÂ¡lido Ã¢â‚¬â€ confere o formato" } });
        return;
      }
      const email = parsed.data;

      const found = await db.select().from(customers).where(eq(customers.email, email)).limit(1);
      const customer = found[0];
      if (customer) {
        try {
          const { token } = await createPasswordReset(db, { customerId: customer.id, ip: request.ip });
          await sendResetEmail(config, {
            to: customer.email,
            name: customer.name,
            url: resetUrl(config, token),
          });
          await writeAudit(db, request, {
            action: "auth.password.forgot",
            entity: "customer",
            entityId: customer.id,
            actorLabel: maskEmail(email),
          });
        } catch (error) {
          // Falha de envio nÃƒÂ£o muda a resposta (vazaria existÃƒÂªncia) Ã¢â‚¬â€ vai pra outbox.
          const reason = error instanceof Error ? error.message : String(error);
          request.log.error({ err: error }, "falha ao enviar redefiniÃƒÂ§ÃƒÂ£o de senha");
          await reportMailFailure(db, reason);
        }
      }

      reply.send({
        success: true,
        message: "Se houver uma conta com esse e-mail, o link de redefiniÃƒÂ§ÃƒÂ£o chega em instantes. Confira tambÃƒÂ©m o spam.",
      });
    },
  );

  // ---------------------------------------------------- Esqueci a senha (2/2)
  app.post("/api/auth/reset-password", { preHandler: authRateLimit(resetPasswordRateLimitRule) }, async (request, reply) => {
    const body = request.body as { token?: unknown; password?: unknown };
    const password = typeof body?.password === "string" ? body.password : "";
    const token = typeof body?.token === "string" ? body.token.trim() : "";
    const pw = passwordSchema.safeParse(password);
    if (!token || token.length < 16 || token.length > 128 || !pw.success) {
      reply.status(400);
      reply.send({
        error: {
          code: "invalid_input",
          message: !pw.success ? "Dados invÃƒÂ¡lidos" : "Link de redefiniÃƒÂ§ÃƒÂ£o invÃƒÂ¡lido",
          details: pw.success ? undefined : pw.error.flatten(),
        },
      });
      return;
    }

    const result = await consumePasswordReset(db, { token, newPassword: password });
    if (!result.ok) {
      reply.status(400);
      reply.send({
        error: {
          code: result.reason === "expired" ? "link_expired" : "link_invalid",
          message:
            result.reason === "expired"
              ? "Este link expirou Ã¢â‚¬â€ peÃƒÂ§a um novo em Ã¢â‚¬Å“Esqueci a senhaÃ¢â‚¬Â."
              : "Este link jÃƒÂ¡ foi usado ou nÃƒÂ£o ÃƒÂ© vÃƒÂ¡lido Ã¢â‚¬â€ peÃƒÂ§a um novo em Ã¢â‚¬Å“Esqueci a senhaÃ¢â‚¬Â.",
        },
      });
      return;
    }

    reply.send({
      success: true,
      message: "Senha alterada. Entre com a nova senha.",
    });
  });

  app.post(
    "/api/auth/login",
    { preHandler: authRateLimit(loginRateLimitRule(config)) },
    async (request, reply) => {
      const parsed = loginSchema.safeParse(request.body);
      if (!parsed.success) {
        reply.status(400);
        reply.send({ error: { code: "invalid_input", message: "Dados invÃƒÂ¡lidos", details: parsed.error.flatten() } });
        return;
      }
      const { email, password, remember } = parsed.data;
      const found = await db.select().from(customers).where(eq(customers.email, email)).limit(1);
      const customer = found[0];
      const { ok } = customer?.passwordHash
        ? await verifyPasswordDetailed(password, customer.passwordHash)
        : { ok: false };
      if (!ok || !customer) {
        await writeAudit(db, request, {
          action: "auth.login.failed",
          entity: "customer",
          actorLabel: maskEmail(email),
        });
        reply.status(401);
        reply.send({ error: { code: "unauthorized", message: "E-mail ou senha incorretos" } });
        return;
      }

      const token = await signJwt({ sub: customer.id, role: "customer", type: "customer" });
      // remember=false Ã¢â€ â€™ cookie de sessÃƒÂ£o (sem Max-Age); default mantÃƒÂ©m 7 dias.
      reply.setCookie(
        "aa_customer",
        token,
        customerCookie(remember === false ? undefined : 60 * 60 * 24 * 7),
      );
      await writeAudit(db, request, {
        action: "auth.login",
        entity: "customer",
        entityId: customer.id,
        actorLabel: maskEmail(email),
      });
      reply.send({ customer: publicCustomer(customer) });
    },
  );

  app.get("/api/auth/me", { preHandler: authRateLimit(customerAccountRateLimitRule) }, async (request, reply) => {
    const token = customerToken(request as never);
    // Sondagem de sessÃƒÂ£o pÃƒÂºblica: sem cookie de cliente a resposta ÃƒÂ© 200 com
    // customer nulo (o cabeÃƒÂ§alho da loja chama isto em toda pÃƒÂ¡gina Ã¢â‚¬â€ 401
    // anÃƒÂ´nimo virava erro de console no navegador). Token invÃƒÂ¡lido ou
    // expirado continua 401: aÃƒÂ­ ÃƒÂ© falha de sessÃƒÂ£o de verdade.
    if (!token) {
      reply.send({ customer: null });
      return;
    }
    try {
      const payload = await verifyJwt(token);
      if (payload.type !== "customer") throw new Error("wrong type");
      const found = await db.select().from(customers).where(eq(customers.id, payload.sub)).limit(1);
      const customer = found[0];
      if (customer && isIssuedBeforePasswordChange(payload.iat, customer.passwordChangedAt)) {
        reply.status(401);
        reply.send({ error: { code: "unauthorized", message: "Token inválido ou expirado" } });
        return;
      }
      if (!customer) {
        reply.status(401);
        reply.send({ error: { code: "unauthorized", message: "NÃƒÂ£o autenticado" } });
        return;
      }
      reply.send({ customer: publicCustomer(customer) });
    } catch {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "Token invÃƒÂ¡lido ou expirado" } });
    }
  });

  // ------------------------------------------- EdiÃƒÂ§ÃƒÂ£o dos prÃƒÂ³prios dados (conta)
  app.put("/api/auth/me", { preHandler: authRateLimit(customerAccountRateLimitRule) }, async (request, reply) => {
    const customer = await requireCustomer(request as never);
    if (!customer) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "NÃƒÂ£o autenticado" } });
      return;
    }
    const parsed = updateProfileSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Dados invÃƒÂ¡lidos", details: parsed.error.flatten() } });
      return;
    }
    const cpf = parsed.data.cpf ? parsed.data.cpf.replace(/\D/g, "") : null;
    const phone = parsed.data.phone?.trim() || null;
    const updated = await db
      .update(customers)
      .set({ name: parsed.data.name, cpf, phone })
      .where(eq(customers.id, customer.id))
      .returning();
    const row = updated[0];
    if (!row) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "NÃƒÂ£o autenticado" } });
      return;
    }
    await writeAudit(db, request, {
      action: "customer.profile.update",
      entity: "customer",
      entityId: row.id,
      actorLabel: maskEmail(row.email),
    });
    reply.send({ customer: publicCustomer(row) });
  });

  // Troca de senha do cliente logado (conta): exige a senha atual (tentativa
  // de adivinhacao -> regra de login), grava o hash novo + passwordChangedAt
  // (revoga tokens antigos) e reemite o cookie aa_customer ja valido.
  app.post("/api/auth/change-password", { preHandler: authRateLimit(loginRateLimitRule(config)) }, async (request, reply) => {
    const customer = await requireCustomer(request as never);
    if (!customer) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "Não autenticado" } });
      return;
    }
    const parsed = z
      .object({
        currentPassword: z.string().min(1).max(128),
        newPassword: passwordSchema,
      })
      .safeParse(request.body);
    if (!parsed.success) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Dados inválidos", details: parsed.error.flatten() } });
      return;
    }
    const { currentPassword, newPassword } = parsed.data;
    const found = await db.select().from(customers).where(eq(customers.id, customer.id)).limit(1);
    const row = found[0];
    if (!row) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "Não autenticado" } });
      return;
    }
    const { ok } = row.passwordHash
      ? await verifyPasswordDetailed(currentPassword, row.passwordHash)
      : { ok: false };
    if (!ok) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "Senha atual incorreta" } });
      return;
    }
    if (newPassword === currentPassword) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "A nova senha deve ser diferente da atual" } });
      return;
    }
    const passwordHash = await hashPassword(newPassword);
    const updated = await db
      .update(customers)
      .set({ passwordHash, passwordChangedAt: new Date() })
      .where(eq(customers.id, row.id))
      .returning();
    if (!updated[0]) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "Não autenticado" } });
      return;
    }
    const token = await signJwt({ sub: row.id, role: "customer", type: "customer" });
    reply.setCookie("aa_customer", token, customerCookie(60 * 60 * 24 * 7));
    reply.send({ ok: true });
  });

  // ------------------------------------------- EndereÃƒÂ§os salvos do cliente
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  app.get("/api/customer/addresses", { preHandler: authRateLimit(customerAccountRateLimitRule) }, async (request, reply) => {
    const customer = await requireCustomer(request as never);
    if (!customer) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "NÃƒÂ£o autenticado" } });
      return;
    }
    const rows = await db
      .select()
      .from(customerAddresses)
      .where(eq(customerAddresses.customerId, customer.id))
      .orderBy(desc(customerAddresses.isDefault));
    reply.send({ items: rows });
  });

  app.post("/api/customer/addresses", { preHandler: authRateLimit(customerAccountRateLimitRule) }, async (request, reply) => {
    const customer = await requireCustomer(request as never);
    if (!customer) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "NÃƒÂ£o autenticado" } });
      return;
    }
    const parsed = savedAddressSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Dados invÃƒÂ¡lidos", details: parsed.error.flatten() } });
      return;
    }
    const input = parsed.data;
    const wantDefault = input.isDefault === true;
    const created = await db.transaction(async (tx) => {
      const existing = await tx
        .select({ n: count() })
        .from(customerAddresses)
        .where(eq(customerAddresses.customerId, customer.id));
      const isFirst = (existing[0]?.n ?? 0) === 0;
      const makeDefault = wantDefault || isFirst;
      if (makeDefault) {
        await tx
          .update(customerAddresses)
          .set({ isDefault: false })
          .where(eq(customerAddresses.customerId, customer.id));
      }
      const rows = await tx
        .insert(customerAddresses)
        .values({
          customerId: customer.id,
          recipient: input.recipient,
          zip: input.zip,
          street: input.street,
          number: input.number,
          complement: input.complement || null,
          neighborhood: input.neighborhood,
          city: input.city,
          state: input.state.toUpperCase(),
          country: input.country,
          isDefault: makeDefault,
        })
        .returning();
      return rows[0]!;
    });
    reply.status(201);
    reply.send({ address: created });
  });

  app.put("/api/customer/addresses/:id", { preHandler: authRateLimit(customerAccountRateLimitRule) }, async (request, reply) => {
    const customer = await requireCustomer(request as never);
    if (!customer) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "NÃƒÂ£o autenticado" } });
      return;
    }
    const { id } = request.params as { id: string };
    const parsed = savedAddressSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Dados invÃƒÂ¡lidos", details: parsed.error.flatten() } });
      return;
    }
    if (!UUID_RE.test(id)) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "EndereÃƒÂ§o nÃƒÂ£o encontrado" } });
      return;
    }
    const found = await db
      .select()
      .from(customerAddresses)
      .where(eq(customerAddresses.id, id))
      .limit(1);
    if (!found[0] || found[0].customerId !== customer.id) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "EndereÃƒÂ§o nÃƒÂ£o encontrado" } });
      return;
    }
    const input = parsed.data;
    const wantDefault = input.isDefault === true;
    const updated = await db.transaction(async (tx) => {
      if (wantDefault) {
        await tx
          .update(customerAddresses)
          .set({ isDefault: false })
          .where(and(eq(customerAddresses.customerId, customer.id), ne(customerAddresses.id, id)));
      }
      const rows = await tx
        .update(customerAddresses)
        .set({
          recipient: input.recipient,
          zip: input.zip,
          street: input.street,
          number: input.number,
          complement: input.complement || null,
          neighborhood: input.neighborhood,
          city: input.city,
          state: input.state.toUpperCase(),
          country: input.country,
          ...(wantDefault ? { isDefault: true } : {}),
        })
        .where(eq(customerAddresses.id, id))
        .returning();
      return rows[0]!;
    });
    reply.send({ address: updated });
  });

  app.delete("/api/customer/addresses/:id", { preHandler: authRateLimit(customerAccountRateLimitRule) }, async (request, reply) => {
    const customer = await requireCustomer(request as never);
    if (!customer) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "NÃƒÂ£o autenticado" } });
      return;
    }
    const { id } = request.params as { id: string };
    if (!UUID_RE.test(id)) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "EndereÃƒÂ§o nÃƒÂ£o encontrado" } });
      return;
    }
    const removed = await db.transaction(async (tx) => {
      const found = await tx
        .select()
        .from(customerAddresses)
        .where(eq(customerAddresses.id, id))
        .limit(1);
      const row = found[0];
      if (!row || row.customerId !== customer.id) return null;
      await tx.delete(customerAddresses).where(eq(customerAddresses.id, id));
      if (row.isDefault) {
        const rest = await tx
          .select({ id: customerAddresses.id })
          .from(customerAddresses)
          .where(eq(customerAddresses.customerId, customer.id))
          .limit(1);
        if (rest[0]?.id) {
          await tx.update(customerAddresses).set({ isDefault: true }).where(eq(customerAddresses.id, rest[0].id));
        }
      }
      return { id: row.id };
    });
    if (!removed) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "EndereÃƒÂ§o nÃƒÂ£o encontrado" } });
      return;
    }
    reply.send({ success: true });
  });

  // ------------------------------------------- Foto de perfil do cliente
  // Uma por conta (ÃƒÂ­ndice ÃƒÂºnico Ã¢â€ â€™ upsert no POST). O navegador jÃƒÂ¡ reduz a
  // 512px antes de enviar; aqui a rÃƒÂ©gua ÃƒÂ© magic bytes (JPEG/PNG/WebP) e 1 MB.
  const AVATAR_MAX_BYTES = 1024 * 1024;

  app.get("/api/customer/avatar", { preHandler: authRateLimit(customerAccountRateLimitRule) }, async (request, reply) => {
    const customer = await requireCustomer(request as never);
    if (!customer) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "NÃƒÂ£o autenticado" } });
      return;
    }
    const rows = await db
      .select({ mime: customerAvatars.mime, bytes: customerAvatars.bytes })
      .from(customerAvatars)
      .where(eq(customerAvatars.customerId, customer.id))
      .limit(1);
    const row = rows[0];
    if (!row) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Sem foto de perfil" } });
      return;
    }
    reply.header("cache-control", "private, max-age=600");
    reply.header("x-content-type-options", "nosniff");
    reply.type(row.mime);
    reply.send(row.bytes);
  });

  app.post("/api/customer/avatar", { bodyLimit: 4 * 1024 * 1024, preHandler: authRateLimit(avatarUploadRateLimitRule) }, async (request, reply) => {
    const customer = await requireCustomer(request as never);
    if (!customer) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "NÃƒÂ£o autenticado" } });
      return;
    }
    const body = request.body as { image?: string };
    const data = typeof body?.image === "string" ? body.image : "";
    if (!data) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Campo 'image' (base64) ÃƒÂ© obrigatÃƒÂ³rio" } });
      return;
    }
    const b64 = data.startsWith("data:") ? data.slice(data.indexOf(",") + 1) : data;
    if (!b64 || b64.length > Math.ceil((AVATAR_MAX_BYTES * 4) / 3) + 1024) {
      reply.status(400);
      reply.send({ error: { code: "image_too_large", message: `Imagem excede ${Math.round(AVATAR_MAX_BYTES / 1024)} KB.` } });
      return;
    }
    let buf: Buffer;
    try {
      buf = Buffer.from(b64, "base64");
    } catch {
      reply.status(400);
      reply.send({ error: { code: "image_invalid", message: "Imagem em base64 invÃƒÂ¡lida." } });
      return;
    }
    if (buf.length === 0 || buf.length > AVATAR_MAX_BYTES) {
      reply.status(400);
      reply.send({ error: { code: "image_too_large", message: `Imagem excede ${Math.round(AVATAR_MAX_BYTES / 1024)} KB.` } });
      return;
    }
    const mime = sniffImageMime(buf);
    if (!mime) {
      reply.status(400);
      reply.send({ error: { code: "image_type", message: "Formato nÃƒÂ£o suportado: envie JPEG, PNG ou WebP." } });
      return;
    }
    await db
      .insert(customerAvatars)
      .values({ customerId: customer.id, mime, bytes: buf, sizeBytes: buf.length })
      .onConflictDoUpdate({
        target: customerAvatars.customerId,
        set: { mime, bytes: buf, sizeBytes: buf.length },
      });
    reply.send({ avatar: true, mime, sizeBytes: buf.length });
  });

  app.delete("/api/customer/avatar", { preHandler: authRateLimit(customerAccountRateLimitRule) }, async (request, reply) => {
    const customer = await requireCustomer(request as never);
    if (!customer) {
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "NÃƒÂ£o autenticado" } });
      return;
    }
    await db.delete(customerAvatars).where(eq(customerAvatars.customerId, customer.id));
    reply.send({ ok: true });
  });

  // Convite de admin (B.3): aceite pÃƒÂºblico controlado por token Ã¢â‚¬â€ NÃƒÆ’O cria admin sem convite.
  app.post(
    "/api/auth/invite/accept",
    { preHandler: authRateLimit(registerRateLimitRule(config)) },
    async (request, reply) => {
      const body = (request.body ?? {}) as { token?: string; password?: string; name?: string };
      const token = String(body.token ?? "");
      const password = String(body.password ?? "");
      if (!token || password.length < 8) {
        return reply.status(400).send({ error: { code: "invalid_input", message: "Token e senha (mÃƒÂ­n. 8 caracteres) sÃƒÂ£o obrigatÃƒÂ³rios" } });
      }
      try {
        const result = await acceptInvite(db, { token, password, name: body.name });
        await writeAudit(db, request, { action: "invite.accepted", entity: "user", entityId: result.userId, actorLabel: maskEmail(result.email) });
        reply.status(201).send({ ok: true, userId: result.userId, mfaSetupRequired: true });
      } catch (e: any) {
        const domain = domainError(e);
        if (domain) {
          reply.status(domain.status).send({ error: { code: domain.code, message: domain.message || "Convite inválido" } });
        } else {
          request.log.error({ err: e }, "invite/accept: erro nao-dominio sanitizado");
          reply.status(500).send({ error: { code: "internal_error", message: "Erro interno" } });
        }
      }
    },
  );

  app.post("/api/auth/admin-logout", { preHandler: authRateLimit(logoutRateLimitRule) }, async (request, reply) => {
    const presented = (request.cookies as any)?.[ADMIN_SESSION_COOKIE];
    if (presented) {
      try {
        await db.update(schema.sessions).set({ revokedAt: new Date() }).where(eq(schema.sessions.tokenHash, hashToken(String(presented))));
      } catch {}
    }
    reply.clearCookie(ADMIN_SESSION_COOKIE, {
      path: "/",
      httpOnly: true,
      sameSite: config.COOKIE_SAMESITE,
      secure: config.NODE_ENV === "production" || config.COOKIE_SAMESITE === "none",
    });
    await writeAudit(db, request, { action: "auth.admin.logout", entity: "user" });
    reply.send({ success: true });
  });

  app.post("/api/auth/logout", { preHandler: authRateLimit(logoutRateLimitRule) }, async (request, reply) => {
    reply.clearCookie("aa_customer", {
      path: "/",
      httpOnly: true,
      sameSite: config.COOKIE_SAMESITE,
      secure: config.NODE_ENV === "production" || config.COOKIE_SAMESITE === "none",
    });
    await writeAudit(db, request, { action: "auth.logout", entity: "customer" });
    reply.send({ success: true });
  });

  // ---------------------------------------------------- Auth cliente (Google/Supabase)
  // O navegador autentica no Supabase (provedor Google) e envia o access_token.
  // A API verifica o token no Supabase (GET /auth/v1/user) Ã¢â‚¬â€ nunca confia em
  // identidade vinda sÃƒÂ³ do cliente Ã¢â‚¬â€, localiza/cria o cliente pelo e-mail
  // verificado e emite o cookie aa_customer (mesma sessÃƒÂ£o das demais rotas).
  app.post(
    "/api/auth/google",
    { preHandler: authRateLimit(loginRateLimitRule(config)) },
    async (request, reply) => {
      const body = (request.body ?? {}) as { accessToken?: unknown };
      const accessToken = typeof body.accessToken === "string" ? body.accessToken.trim() : "";
      if (!accessToken) {
        reply.status(400);
        reply.send({ error: { code: "invalid_input", message: "Token de acesso ausente" } });
        return;
      }

      let sbUser: { email?: string | null; email_confirmed_at?: string | null; confirmed_at?: string | null; user_metadata?: Record<string, unknown> };
      try {
        const res = await fetch(`${config.SUPABASE_URL}/auth/v1/user`, {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            apikey: config.SUPABASE_PUBLISHABLE_KEY,
          },
        });
        if (!res.ok) {
          reply.status(401);
          reply.send({ error: { code: "unauthorized", message: "SessÃƒÂ£o do Google invÃƒÂ¡lida ou expirada. Tente entrar de novo." } });
          return;
        }
        sbUser = (await res.json()) as typeof sbUser;
      } catch {
        reply.status(502);
        reply.send({ error: { code: "upstream_error", message: "NÃƒÂ£o foi possÃƒÂ­vel validar o acesso agora. Tente de novo." } });
        return;
      }

      const rawEmail = typeof sbUser.email === "string" ? sbUser.email.trim().toLowerCase() : "";
      const confirmed = sbUser.email_confirmed_at || sbUser.confirmed_at;
      if (!rawEmail || !confirmed) {
        reply.status(401);
        reply.send({ error: { code: "unauthorized", message: "Conta Google sem e-mail verificado." } });
        return;
      }

      const meta = sbUser.user_metadata ?? {};
      const name =
        (typeof meta.full_name === "string" && meta.full_name.trim()) ||
        (typeof meta.name === "string" && meta.name.trim()) ||
        rawEmail.split("@")[0] ||
        "Cliente";

      let found = await db.select().from(customers).where(eq(customers.email, rawEmail)).limit(1);
      let customer = found[0];
      let created = false;

      if (!customer) {
        let inserted: (typeof customers.$inferSelect)[] = [];
        try {
          inserted = await db
            .insert(customers)
            .values({ name, email: rawEmail, passwordHash: null })
            .onConflictDoNothing({ target: customers.email })
            .returning();
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (!message.includes("duplicate key")) throw error;
          inserted = [];
        }
        customer = inserted[0];
        if (!customer) {
          found = await db.select().from(customers).where(eq(customers.email, rawEmail)).limit(1);
          customer = found[0];
        } else {
          created = true;
        }
      }

      if (!customer) {
        reply.status(500);
        reply.send({ error: { code: "internal", message: "NÃƒÂ£o foi possÃƒÂ­vel concluir o acesso." } });
        return;
      }

      const token = await signJwt({ sub: customer.id, role: "customer", type: "customer" });
      reply.setCookie("aa_customer", token, customerCookie(60 * 60 * 24 * 7));
      await writeAudit(db, request, {
        action: created ? "auth.google_register" : "auth.google_login",
        entity: "customer",
        entityId: customer.id,
        actorLabel: maskEmail(rawEmail),
      });
      reply.send({ customer: publicCustomer(customer), created });
    },
  );

  // ---------------------------------------------------------- Auth admin (users)
  //
  // SessÃƒÂ£o do painel: cookie HttpOnly e NADA no corpo da resposta. Token no
  // corpo vira accessible ao JavaScript da pÃƒÂ¡gina (superfÃƒÂ­cie de XSS) sem
  // ganhar nada Ã¢â‚¬â€ o cookie HttpOnly nÃƒÂ£o ÃƒÂ© lido por script.
  app.post(
    "/api/auth/admin-login",
    { preHandler: authRateLimit(adminLoginRateLimitRule(config)) },
    async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Dados invÃƒÂ¡lidos", details: parsed.error.flatten() } });
      return;
    }
    const { email, password } = parsed.data;
    const keys = lockoutKeys(email, request.ip);
    if (await isLocked(db, keys)) {
      await writeAudit(db, request, { action: "auth.admin.login.locked", entity: "user", actorLabel: maskEmail(email) });
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "E-mail ou senha incorretos" } });
      return;
    }
    const found = await db.select().from(users).where(eq(users.email, email)).limit(1);
    const user = found[0];
    const verification = user?.passwordHash
      ? await verifyPasswordDetailed(password, user.passwordHash)
      : { ok: false as const };
    if (!user || !user.active || !verification.ok) {
      await registerFailure(db, keys);
      await writeAudit(db, request, {
        action: "auth.admin.login.failed",
        entity: "user",
        entityId: user?.id ?? null,
        actorLabel: maskEmail(email),
      });
      reply.status(401);
      reply.send({ error: { code: "unauthorized", message: "E-mail ou senha incorretos" } });
      return;
    }
    await registerSuccess(db, keys);
    // Rehash transparente: bcrypt legado Ã¢â€ â€™ argon2id no primeiro login bem-sucedido.
    if (verification.rehash) {
      await db.update(users).set({ passwordHash: verification.rehash }).where(eq(users.id, user.id));
    }
    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
    // RotaÃƒÂ§ÃƒÂ£o no login: revoga sessÃƒÂ£o anterior apresentada (se houver) e emite nova.
    const presented = (request.cookies as any)?.[ADMIN_SESSION_COOKIE];
    if (presented) {
      try {
        await db.update(schema.sessions).set({ revokedAt: new Date() }).where(eq(schema.sessions.tokenHash, hashToken(String(presented))));
      } catch { /* best-effort */ }
    }
    // B.7: login em dispositivo novo Ã¢â€ â€™ outbox na mesma transaÃƒÂ§ÃƒÂ£o da sessÃƒÂ£o.
    const ua = (request.headers["user-agent"] as string | undefined) ?? null;
    const priorSameDevice = ua
      ? await db.select({ id: schema.sessions.id }).from(schema.sessions).where(and(eq(schema.sessions.userId, user.id), eq(schema.sessions.userAgent, ua))).limit(1)
      : [];
    const isNewDevice = priorSameDevice.length === 0;
    const session = await (db as any).transaction(async (tx: any) => {
      const s = await createSession(tx, {
        userId: user.id,
        ip: request.ip,
        userAgent: ua,
        mfaVerified: false,
      });
      if (isNewDevice) {
        await outboxNotify(tx, loginNewDeviceBody({ email: user.email, ip: request.ip, userAgent: ua }));
      }
      return s;
    });
    reply.setCookie(ADMIN_SESSION_COOKIE, session.token, adminSessionCookieOptions(config.NODE_ENV === "production"));
    await writeAudit(db, request, {
      action: "auth.admin.login",
      entity: "user",
      entityId: user.id,
      actorLabel: maskEmail(email),
    });
    // Cookie opaco define a sessÃƒÂ£o Ã¢â‚¬â€ nada sensÃƒÂ­vel no corpo.
    reply.send({
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
      mfaRequired: !!user.mfaEnabled,
      mfaSetupRequired: !user.mfaEnabled,
    });
  });

  // Troca de senha self-service do operador (SECURITY-PENDENCIAS). Sessão
  // autenticada do painel: o authMiddleware só deixa passar quem concluiu o
  // MFA nesta sessão (a rota não está nas allowlists de verify/setup), o hook
  // global de CSRF cobre mutações de /api/admin e o rate limit do login do
  // painel segura a adivinhação da senha atual. Ao trocar, TODAS as sessões
  // são revogadas; a nova nasce sem MFA verificado e exige o segundo fator
  // de novo. Senha/token nunca vão para a auditoria.
  app.post(
    "/api/admin/me/password",
    { preHandler: [authRateLimit(adminLoginRateLimitRule(config)), authMiddleware, adminGuard("dashboard", "read")] },
    async (request, reply) => {
      const parsed = z
        .object({
          currentPassword: z.string().min(1).max(128),
          newPassword: passwordSchema,
          confirmPassword: z.string().min(1).max(128),
        })
        .refine((d) => d.newPassword === d.confirmPassword, {
          message: "A confirmação não confere com a nova senha",
          path: ["confirmPassword"],
        })
        .safeParse(request.body);
      if (!parsed.success) {
        reply.status(400);
        reply.send({ error: { code: "invalid_input", message: "Dados inválidos", details: parsed.error.flatten() } });
        return;
      }
      const { currentPassword, newPassword } = parsed.data;
      if (newPassword === currentPassword) {
        reply.status(400);
        reply.send({ error: { code: "invalid_input", message: "A nova senha deve ser diferente da atual" } });
        return;
      }
      const actor = (request as any).user as { sub: string; email?: string } | undefined;
      if (!actor?.sub) {
        reply.status(401);
        reply.send({ error: { code: "unauthorized", message: "Não autenticado" } });
        return;
      }
      const found = await db.select().from(users).where(eq(users.id, actor.sub)).limit(1);
      const row = found[0];
      if (!row) {
        reply.status(401);
        reply.send({ error: { code: "unauthorized", message: "Não autenticado" } });
        return;
      }
      const { ok } = row.passwordHash
        ? await verifyPasswordDetailed(currentPassword, row.passwordHash)
        : { ok: false };
      if (!ok) {
        await writeAudit(db, request, {
          action: "auth.admin.password.change_failed",
          entity: "user",
          entityId: row.id,
          actorLabel: maskEmail(row.email),
        });
        reply.status(401);
        reply.send({ error: { code: "unauthorized", message: "Senha atual incorreta" } });
        return;
      }
      const passwordHash = await hashPassword(newPassword);
      await db.update(users).set({ passwordHash }).where(eq(users.id, row.id));
      await revokeAllUserSessions(db, row.id);
      const session = await createSession(db, {
        userId: row.id,
        ip: request.ip,
        userAgent: (request.headers["user-agent"] as string | undefined) ?? null,
        mfaVerified: false,
      });
      reply.setCookie(ADMIN_SESSION_COOKIE, session.token, adminSessionCookieOptions(config.NODE_ENV === "production"));
      await writeAudit(db, request, {
        action: "auth.admin.password.change",
        entity: "user",
        entityId: row.id,
        actorLabel: maskEmail(row.email),
      });
      reply.send({ ok: true });
    },
  );

  // ---------------------------------------------------------- Admin clientes
  app.get(
    "/api/admin/customers",
    { preHandler: [authMiddleware, adminGuard("customers", "read")] },
    async (request, reply) => {
      const q = request.query as Record<string, string | undefined>;
      const term = (q.q ?? "").trim();
      const query = db.select().from(customers).orderBy(desc(customers.createdAt)).$dynamic();
      if (term) {
        const pattern = `%${escapeLike(term)}%`;
        query.where(sql`${customers.name} ILIKE ${pattern} OR ${customers.email} ILIKE ${pattern}`);
      }
      const rows = await query.limit(200);
      reply.send({ items: rows.map(adminCustomer), total: rows.length });
    },
  );

  app.get(
    "/api/admin/customers/:id",
    { preHandler: [authMiddleware, adminGuard("customers", "read")] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const found = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
      if (!found[0]) {
        reply.status(404);
        reply.send({ error: { code: "not_found", message: "Cliente nÃƒÂ£o encontrado" } });
        return;
      }
      reply.send({ customer: adminCustomer(found[0]!) });
    },
  );

  app.post(
    "/api/admin/customers",
    { preHandler: [authMiddleware, adminGuard("customers", "create")] },
    async (request, reply) => {
      const parsed = adminCustomerSchema.safeParse(request.body);
      if (!parsed.success) {
        reply.status(400);
        reply.send({ error: { code: "invalid_input", message: "Dados invÃƒÂ¡lidos", details: parsed.error.flatten() } });
        return;
      }
      const { name, email, password, cpf, phone, notes } = parsed.data;
      const existing = await db.select().from(customers).where(eq(customers.email, email)).limit(1);
      if (existing.length > 0) {
        reply.status(409);
        reply.send({ error: { code: "email_taken", message: "E-mail jÃƒÂ¡ cadastrado" } });
        return;
      }
      const passwordHash = password ? await hashPassword(password) : null;
      const inserted = await db
        .insert(customers)
        .values({
          name,
          email,
          passwordHash,
          cpf: cpf ? cpf.replace(/\D/g, "") : null,
          phone: phone || null,
          notes: notes || null,
        })
        .returning();
      const created = inserted[0];
      if (!created) {
        reply.status(500);
        reply.send({ error: { code: "internal_error", message: "Falha ao cadastrar cliente" } });
        return;
      }
      await db
        .insert(auditLogs)
        .values({ action: "customer.created", entity: "customers", entityId: created.id });
      reply.status(201);
      reply.send({ customer: adminCustomer(created) });
    },
  );

  // ---------------------------------------------------------- Admin mÃƒÂ©tricas
  app.get(
    "/api/admin/metrics",
    { preHandler: [authMiddleware, adminGuard("dashboard", "read")] },
    async (request, reply) => {
      const [oTotal, oApproved, pTotal, lowStock, outOfStock, cbTotal, oPending, pNoImage] = await Promise.all([
        db.select({ value: count() }).from(orders),
        db.select({ value: count() }).from(orders).where(eq(orders.status, "pagamento_aprovado")),
        db.select({ value: count() }).from(products).where(eq(products.published, true)),
        // Estoque baixo ÃƒÂ© estoque ACABANDO (tem unidade, mas no limite). Item
        // zerado ÃƒÂ© "esgotado" e tem cartÃƒÂ£o prÃƒÂ³prio Ã¢â‚¬â€ antes os dois caÃƒÂ­am na
        // mesma regra e todo SKU sem estoque (min=0) virava falso alerta.
        db
          .select({ value: count() })
          .from(inventory)
          .where(sql`${inventory.physical} - ${inventory.reserved} > 0 and ${inventory.physical} - ${inventory.reserved} <= ${inventory.minQuantity}`),
        db
          .select({ value: count() })
          .from(inventory)
          .where(sql`${inventory.physical} - ${inventory.reserved} <= 0`),
        db.select({ value: count() }).from(payments).where(eq(payments.status, "chargeback")),
        db.select({ value: count() }).from(orders).where(eq(orders.status, "aguardando_pagamento")),
        db
          .select({ value: sql<number>`count(distinct ${products.id})` })
          .from(products)
          .leftJoin(productImages, eq(productImages.productId, products.id))
          .where(and(eq(products.published, true), isNull(productImages.id))),
      ]);
      const revenueRows = await db.select({ total: orders.totalCents }).from(orders).where(eq(orders.status, "pagamento_aprovado"));
      const revenueCents = revenueRows.reduce((a, r) => a + r.total, 0);
      // Valor contestado vem da disputa registrada (chargebacks), nÃƒÂ£o de chute.
      const cbAmountRows = await db
        .select({ amount: chargebacks.amountCents })
        .from(chargebacks);
      const chargebackAmountCents = cbAmountRows.reduce((a, r) => a + r.amount, 0);
      // ComparaÃƒÂ§ÃƒÂ£o dia a dia Ã¢â‚¬â€ contagem real no banco, nada chutado no painel.
      const startToday = new Date();
      startToday.setHours(0, 0, 0, 0);
      const startYesterday = new Date(startToday.getTime() - 24 * 60 * 60 * 1000);
      const [todayCount, yesterdayCount, todayRevenue] = await Promise.all([
        db.select({ value: count() }).from(orders).where(gte(orders.createdAt, startToday)),
        db
          .select({ value: count() })
          .from(orders)
          .where(and(gte(orders.createdAt, startYesterday), lt(orders.createdAt, startToday))),
        db
          .select({ total: orders.totalCents })
          .from(orders)
          .where(and(eq(orders.status, "pagamento_aprovado"), gte(orders.createdAt, startToday))),
      ]);
      reply.send({
        period: "today",
        generatedAt: new Date().toISOString(),
        ordersTotal: Number(oTotal[0]?.value ?? 0),
        ordersApproved: Number(oApproved[0]?.value ?? 0),
        ordersToday: Number(todayCount[0]?.value ?? 0),
        ordersYesterday: Number(yesterdayCount[0]?.value ?? 0),
        ordersPending: Number(oPending[0]?.value ?? 0),
        ordersPaid: Number(oApproved[0]?.value ?? 0),
        productsNoImage: Number(pNoImage[0]?.value ?? 0),
        revenueTodayCents: todayRevenue.reduce((a, r) => a + r.total, 0),
        productsPublished: Number(pTotal[0]?.value ?? 0),
        lowStock: Number(lowStock[0]?.value ?? 0),
        outOfStock: Number(outOfStock[0]?.value ?? 0),
        chargebacks: Number(cbTotal[0]?.value ?? 0),
        chargebackAmountCents,
        revenueCents,
        ticketCents: revenueRows.length ? Math.floor(revenueCents / revenueRows.length) : 0,
      });
    },
  );

  // ---------------------------------------------------------- Admin produtos
  app.get(
    "/api/admin/products",
    { preHandler: [authMiddleware, adminGuard("products", "read")] },
    async (request, reply) => {
      const role = normalizeRole((request as any).user?.role);
      const showCost = canSeeCost(role);
      const rows = await db.select().from(products).orderBy(desc(products.createdAt));
      // TrÃƒÂªs consultas no total (produtos, variantes, estoque/imagens agrupados
      // em memÃƒÂ³ria) Ã¢â‚¬â€ nada de uma query por produto: com pool max:1 isso
      // serializa centenas de idas ao banco e derruba a tela em timeout.
      const productIds = rows.map((r) => r.id);
      const [allVariants, imageRows] = productIds.length
        ? await Promise.all([
            db.select().from(productVariants).where(inArray(productVariants.productId, productIds)),
            db.select({ productId: productImages.productId }).from(productImages).where(inArray(productImages.productId, productIds)),
          ])
        : [[], []];
      const variantIds = allVariants.map((v) => v.id);
      const stockRows = variantIds.length
        ? await db.select().from(inventory).where(inArray(inventory.variantId, variantIds))
        : [];
      const stockByVariant = new Map(
        stockRows.map((s) => [
          s.variantId,
          { physical: s.physical, reserved: s.reserved, available: s.physical - s.reserved, minQuantity: s.minQuantity },
        ]),
      );
      const variantsByProduct = new Map<string, Array<(typeof allVariants)[number]>>();
      for (const v of allVariants) {
        const list = variantsByProduct.get(v.productId) ?? [];
        list.push(v);
        variantsByProduct.set(v.productId, list);
      }
      const imageCountByProduct = new Map<string, number>();
      for (const im of imageRows) {
        imageCountByProduct.set(im.productId, (imageCountByProduct.get(im.productId) ?? 0) + 1);
      }
      const items = rows.map((row) => {
        const variants = (variantsByProduct.get(row.id) ?? []).map((v) => ({
          ...v,
          stock: stockByVariant.get(v.id) ?? { physical: 0, reserved: 0, available: 0, minQuantity: 0 },
        }));
        const imageCount = imageCountByProduct.get(row.id) ?? 0;
        // ProntidÃƒÂ£o olha as variantes ATIVAS (as que a loja vende): uma
        // variante inativa com peso nÃƒÂ£o deixa o produto "pronto" Ã¢â‚¬â€ e o
        // contador de "sem peso" do dashboard usa o mesmo recorte.
        const sellable = variants.filter((v) => v.active);
        const readySource = sellable.length > 0 ? sellable : variants;
        const readiness = getProductReadiness({
          hasSku: readySource.some((v) => Boolean(v.sku?.trim())),
          hasPrice: readySource.some((v) => (v.promoPriceCents ?? v.priceCents ?? 0) > 0),
          hasImage: imageCount > 0,
          hasDescription: Boolean(row.description?.trim() || row.shortDescription?.trim()),
          // Toda variante vendÃƒÂ¡vel precisa de peso (o frete ÃƒÂ© calculado por
          // variante) Ã¢â‚¬â€ mesmo predicado do contador "sem peso" do dashboard.
          hasShippingData: readySource.length > 0 && readySource.every((v) => (v.weightGrams ?? 0) > 0),
          hasCategory: Boolean(row.categoryId),
          ageRuleValid: row.ageRestricted != null,
        });
        const p: any = { ...row, name: decodeHtmlEntities(row.name), variants, imageCount, readiness };
        if (!showCost) delete p.costCents;
        return p;
      });
      reply.send({ items });
    },
  );

  app.post(
    "/api/admin/products",
    { preHandler: [authMiddleware, adminGuard("products", "create")] },
    async (request, reply) => {
      const parsed = productSchema.safeParse(request.body);
      if (!parsed.success) {
        reply.status(400);
        reply.send({ error: { code: "invalid_input", message: "Dados invÃƒÂ¡lidos", details: parsed.error.flatten() } });
        return;
      }
      const data = parsed.data;
      const role = normalizeRole((request as any).user?.role);
      const actorId = (request as any).user?.sub ?? null;
      const actorLabel = (request as any).user?.email ?? role ?? null;
      const condicao = (data as any).condicao ?? "novo";
      const estadoConservacao = String((data as any).estadoConservacao ?? "").trim();
      if ((condicao === "usado" || condicao === "seminovo") && !estadoConservacao) {
        reply.status(400);
        reply.send({ error: { code: "invalid_input", message: "Produtos usados/seminovos exigem estado de conservaÃƒÂ§ÃƒÂ£o." } });
        return;
      }
      const costCents = canSeeCost(role) ? ((data as any).costCents ?? null) : null;
      if (costCents != null && costCents < 0) {
        reply.status(400);
        reply.send({ error: { code: "invalid_input", message: "Custo nÃƒÂ£o pode ser negativo." } });
        return;
      }
      const videos = Array.isArray((data as any).videos) ? (data as any).videos : [];
      const technical = (data as any).technical && typeof (data as any).technical === "object" ? (data as any).technical : {};
      const publishedAt = data.published ? new Date() : null;
      // CAT-12: sem flag explÃƒÂ­cita, o produto herda a restriÃƒÂ§ÃƒÂ£o 18+ da categoria.
      let ageRestricted = data.ageRestricted;
      if (ageRestricted === undefined) {
        const [cat] = await db
          .select({ ageRestricted: categories.ageRestricted })
          .from(categories)
          .where(eq(categories.id, data.categoryId))
          .limit(1);
        ageRestricted = cat?.ageRestricted ?? false;
      }
      try {
        // FASE3-ATOMIC-PRODUCT: produto+variantes+invent?rio+hist?rico+auditoria em transa??o ?nica
        const { product, variants } = await (db as any).transaction(async (tx: any) => {
          const [product] = await tx
            .insert(products)
            .values({
              name: decodeHtmlEntities(String(data.name)),
              slug: data.slug,
              description: decodeHtmlEntities(String(data.description ?? "")),
              shortDescription: decodeHtmlEntities(String((data as any).shortDescription ?? "")),
              categoryId: data.categoryId,
              brandId: data.brandId ?? null,
              ageRestricted,
              featured: data.featured,
              published: data.published,
              condicao,
              estadoConservacao,
              acessoriosIncluidos: String((data as any).acessoriosIncluidos ?? ""),
              garantiaDias: Number.isFinite((data as any).garantiaDias) ? Math.max(0, (data as any).garantiaDias | 0) : 30,
              tags: String((data as any).tags ?? ""),
              seoTitle: String((data as any).seoTitle ?? ""),
              seoDescription: String((data as any).seoDescription ?? ""),
              technical,
              videos,
              costCents,
              publishedAt,
            } as any)
            .returning();
          if (!product) throw new Error("product insert failed");
          const variants = [];
          for (const v of data.variants) {
            const [variant] = await tx
              .insert(productVariants)
              .values({
                productId: product.id,
                sku: v.sku,
                name: v.name,
                priceCents: v.priceCents,
                promoPriceCents: v.promoPriceCents ?? null,
                weightGrams: v.weightGrams,
                active: v.active,
              })
              .returning();
            if (!variant) continue;
            const existing = await tx.select().from(inventory).where(eq(inventory.variantId, variant.id));
            if (!existing[0]) {
              await tx.insert(inventory).values({
                variantId: variant.id,
                physical: v.stockPhysical,
                reserved: 0,
                minQuantity: v.stockMin,
              });
            }
            variants.push(variant);
          }
          await tx.insert(auditLogs).values({ actorUserId: actorId, action: "product.created", entity: "products", entityId: product.id } as any);
          await appendProductHistory(tx, [
            { productId: product.id, actorUserId: actorId, actorLabel, field: "created", beforeValue: null, afterValue: { slug: data.slug, condicao } },
            ...(data.published ? [{ productId: product.id, actorUserId: actorId, actorLabel, field: "published", beforeValue: false, afterValue: true }] : []),
          ]);
          return { product, variants };
        });
        const out: any = { ...product, variants };
        if (!canSeeCost(role)) delete out.costCents;
        reply.status(201);
        reply.send({ product: out });
      } catch (err: any) {
        const msg = String(err?.cause?.message || err?.message || "");
        if (/unique|duplicate/i.test(msg)) {
          reply.status(409);
          reply.send({ error: { code: "conflict", message: "Slug ou SKU jÃƒÂ¡ existe." } });
          return;
        }
        throw err;
      }
    },
  );

  app.patch(
    "/api/admin/products/:id",
    { preHandler: [authMiddleware, adminGuard("products", "update")] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as Record<string, any>;
      const found = await db.select().from(products).where(eq(products.id, id)).limit(1);
      if (!found[0]) {
        reply.status(404);
        reply.send({ error: { code: "not_found", message: "Produto n?o encontrado" } });
        return;
      }
      const before = found[0] as any;
      const role = normalizeRole((request as any).user?.role);
      const actorId = (request as any).user?.sub ?? null;
      const actorLabel = (request as any).user?.email ?? role ?? null;
      const set: Record<string, any> = {};
      if (body.archived === true) { body.published = false; body.featured = false; }
      if (body.name !== undefined) set.name = decodeHtmlEntities(String(body.name).trim()).slice(0, 160);
      if (body.slug !== undefined) set.slug = String(body.slug).trim();
      if (body.description !== undefined) set.description = decodeHtmlEntities(String(body.description));
      if (body.shortDescription !== undefined) set.shortDescription = decodeHtmlEntities(String(body.shortDescription)).slice(0, 500);
      if (body.categoryId !== undefined) set.categoryId = body.categoryId;
      if (body.brandId !== undefined) set.brandId = body.brandId || null;
      if (body.ageRestricted !== undefined) set.ageRestricted = !!body.ageRestricted;
      // CAT-12: trocou de categoria sem flag explÃƒÂ­cita Ã¢â€ â€™ herda a regra da nova.
      if (body.categoryId !== undefined && body.ageRestricted === undefined && body.categoryId !== before.categoryId) {
        const [cat] = await db
          .select({ ageRestricted: categories.ageRestricted })
          .from(categories)
          .where(eq(categories.id, body.categoryId))
          .limit(1);
        if (cat) set.ageRestricted = cat.ageRestricted;
      }
      if (body.featured !== undefined) set.featured = !!body.featured;
      if (body.tags !== undefined) set.tags = String(body.tags).slice(0, 500);
      if (body.seoTitle !== undefined) set.seoTitle = String(body.seoTitle).slice(0, 200);
      if (body.seoDescription !== undefined) set.seoDescription = String(body.seoDescription).slice(0, 320);
      if (body.acessoriosIncluidos !== undefined) set.acessoriosIncluidos = String(body.acessoriosIncluidos).slice(0, 1000);
      if (body.garantiaDias !== undefined) {
        const g = Number(body.garantiaDias);
        if (!Number.isFinite(g) || g < 0) { reply.status(400); reply.send({ error: { code: "invalid_input", message: "Garantia n?o pode ser negativa." } }); return; }
        set.garantiaDias = g | 0;
      }
      if (body.condicao !== undefined) {
        const c = String(body.condicao);
        if (!["novo","usado","seminovo"].includes(c)) { reply.status(400); reply.send({ error: { code: "invalid_input", message: "Condi??o inv?lida." } }); return; }
        set.condicao = c;
      }
      if (body.estadoConservacao !== undefined) set.estadoConservacao = String(body.estadoConservacao).slice(0, 120);
      if (body.technical !== undefined && body.technical && typeof body.technical === "object") set.technical = body.technical;
      if (body.videos !== undefined) {
        if (!Array.isArray(body.videos)) { reply.status(400); reply.send({ error: { code: "invalid_input", message: "V?deos inv?lidos." } }); return; }
        const okTypes = new Set(["youtube","vimeo","mp4","external"]);
        for (const v of body.videos) {
          if (!v || typeof v.url !== "string" || !/^https?:\/\//i.test(v.url)) { reply.status(400); reply.send({ error: { code: "invalid_input", message: "URL de v?deo inv?lida." } }); return; }
          if (!okTypes.has(String(v.type || ""))) { reply.status(400); reply.send({ error: { code: "invalid_input", message: "Tipo de v?deo inv?lido." } }); return; }
        }
        set.videos = body.videos;
      }
      if (body.costCents !== undefined) {
        if (!canSeeCost(role)) { reply.status(403); reply.send({ error: { code: "forbidden", message: "Sem permiss?o para editar custo interno." } }); return; }
        if (body.costCents !== null && (typeof body.costCents !== "number" || !Number.isFinite(body.costCents) || body.costCents < 0)) {
          reply.status(400); reply.send({ error: { code: "invalid_input", message: "Custo n?o pode ser negativo." } }); return;
        }
        set.costCents = body.costCents === null ? null : (body.costCents | 0);
      }
      if (body.publishedAt !== undefined) set.publishedAt = body.publishedAt ? new Date(body.publishedAt) : null;
      if (body.published !== undefined) {
        set.published = !!body.published;
        if (set.published && before.publishedAt == null && body.publishedAt === undefined) set.publishedAt = new Date();
      }
      const finalCond = set.condicao ?? before.condicao ?? "novo";
      const finalCons = String(set.estadoConservacao ?? before.estadoConservacao ?? "").trim();
      if ((finalCond === "usado" || finalCond === "seminovo") && !finalCons) {
        reply.status(400); reply.send({ error: { code: "invalid_input", message: "Produtos usados/seminovos exigem estado de conserva??o." } }); return;
      }
      if (Object.keys(set).length === 0) { const o:any={...before}; if(!canSeeCost(role)) delete o.costCents; reply.send({ product: o }); return; }
      try {
        const [updated] = await db.update(products).set(set as any).where(eq(products.id, id)).returning();
        const after = updated as any;
        const hist: any[] = [];
        for (const f of ["published","featured","costCents","publishedAt","slug","condicao","estadoConservacao","name"]) {
          if (f in set) hist.push({ productId: id, actorUserId: actorId, actorLabel, field: f, beforeValue: before[f], afterValue: after[f] });
        }
        if (body.archived === true) hist.push({ productId: id, actorUserId: actorId, actorLabel, field: "archived", beforeValue: false, afterValue: true });
        await appendProductHistory(db, hist);
        const pubChanged = "published" in set && !!before.published !== !!after.published;
        await db.insert(auditLogs).values({ actorUserId: actorId, action: pubChanged ? (after.published ? "product.published" : "product.unpublished") : (body.archived ? "product.archived" : "product.updated"), entity: "products", entityId: id } as any);
        const o:any={...after}; if(!canSeeCost(role)) delete o.costCents; reply.send({ product: o });
      } catch (err: any) {
        const msg = String(err?.cause?.message || err?.message || "");
        if (/unique|duplicate/i.test(msg)) { reply.status(409); reply.send({ error: { code: "conflict", message: "Slug ou SKU j? existe." } }); return; }
        throw err;
      }
    },
  );
  // ---------------------------------------------------------- Admin estoque
  // Resumo em UMA consulta agregada Ã¢â‚¬â€ a tela consome summary/items/movements
  // separados e nunca fica refÃƒÂ©m da mais lenta das trÃƒÂªs.
  app.get(
    "/api/admin/inventory/summary",
    { preHandler: [authMiddleware, adminGuard("inventory", "read")] },
    async (_request, reply) => {
      const [row] = await db
        .select({
          items: count(),
          onHand: sql<number>`coalesce(sum(${inventory.physical}), 0)`,
          reserved: sql<number>`coalesce(sum(${inventory.reserved}), 0)`,
          lowStock: sql<number>`count(*) filter (where ${inventory.physical} - ${inventory.reserved} > 0
            and ${inventory.physical} - ${inventory.reserved} <= ${inventory.minQuantity})`,
          outOfStock: sql<number>`count(*) filter (where ${inventory.physical} - ${inventory.reserved} <= 0)`,
        })
        .from(inventory);
      const onHand = Number(row?.onHand ?? 0);
      const reserved = Number(row?.reserved ?? 0);
      reply.send({
        items: Number(row?.items ?? 0),
        onHand,
        reserved,
        available: onHand - reserved,
        lowStock: Number(row?.lowStock ?? 0),
        outOfStock: Number(row?.outOfStock ?? 0),
      });
    },
  );

  app.get(
    "/api/admin/inventory",
    { preHandler: [authMiddleware, adminGuard("inventory", "read")] },
    async (request, reply) => {
      // JOIN ÃƒÂºnico (sem query por linha): com pool max:1 o N+1 serializava
      // centenas de consultas e a tela ficava presa em "Carregando estoqueÃ¢â‚¬Â¦".
      const q = request.query as Record<string, string | undefined>;
      const query = db
        .select({
          id: inventory.id,
          variantId: inventory.variantId,
          physical: inventory.physical,
          reserved: inventory.reserved,
          minQuantity: inventory.minQuantity,
          updatedAt: inventory.updatedAt,
          available: sql<number>`${inventory.physical} - ${inventory.reserved}`,
          sku: productVariants.sku,
          name: productVariants.name,
        })
        .from(inventory)
        .leftJoin(productVariants, eq(productVariants.id, inventory.variantId))
        .orderBy(asc(inventory.variantId))
        .$dynamic();
      if (q.filter === "low-stock") {
        query.where(sql`${inventory.physical} - ${inventory.reserved} > 0
          and ${inventory.physical} - ${inventory.reserved} <= ${inventory.minQuantity}`);
      } else if (q.filter === "out-of-stock") {
        query.where(sql`${inventory.physical} - ${inventory.reserved} <= 0`);
      }
      const rows = await query;
      reply.send({ items: rows.map((r) => ({ ...r, available: Number(r.available) })) });
    },
  );

  app.post(
    "/api/admin/inventory/movements",
    { preHandler: [authMiddleware, adminGuard("inventory", "update")] },
    async (request, reply) => {
      const parsed = stockMovementSchema.safeParse(request.body);
      if (!parsed.success) {
        reply.status(400);
        reply.send({ error: { code: "invalid_input", message: "Dados invÃƒÂ¡lidos", details: parsed.error.flatten() } });
        return;
      }
      try {
        const actorId = (request as { user?: { sub: string } }).user?.sub ?? null;
        await (db as any).transaction(async (tx: any) => {
          await adjustStockInTx(tx, {
            variantId: parsed.data.variantId,
            type: parsed.data.type,
            quantity: parsed.data.quantity,
            reason: parsed.data.reason,
            userId: actorId ?? undefined,
          });
          await tx.insert(auditLogs).values({
            actorUserId: actorId,
            action: "stock.movement",
            entity: "inventory",
            entityId: parsed.data.variantId,
          } as any);
        });
        reply.send({ ok: true });
      } catch (err) {
        reply.status((err as { status?: number }).status ?? 400);
        reply.send({ error: { code: (err as { code?: string }).code ?? "bad_request", message: err instanceof Error ? err.message : "Erro" } });
      }
    },
  );

  // ---------------------------------------------------------- Admin pedidos
  app.get(
    "/api/admin/orders",
    { preHandler: [authMiddleware, adminGuard("orders", "read")] },
    async (request, reply) => {
      // A lista ÃƒÂ© a mesma que o cartÃƒÂ£o do painel abre. Filtros de entrega sÃƒÂ£o
      // resolvidos no servidor para o nÃƒÂºmero do cartÃƒÂ£o bater com as linhas Ã¢â‚¬â€
      // "enviado" nÃƒÂ£o ÃƒÂ© o mesmo que "atrasado".
      const delivery = (request.query as { delivery?: string })?.delivery;
      let rows;
      if (delivery === "overdue") {
        const joins = await db
          .selectDistinct({ order: orders })
          .from(orders)
          .innerJoin(schema.shipments, eq(schema.shipments.orderId, orders.id))
          .where(
            and(
              eq(orders.status, "enviado"),
              sql`${schema.shipments.shippedAt} is not null
                and ${schema.shipments.estimatedDays} is not null
                and ${schema.shipments.shippedAt} + (${schema.shipments.estimatedDays} || ' days')::interval < now()`,
            ),
          )
          .orderBy(desc(orders.createdAt))
          .limit(200);
        rows = joins.map((j) => j.order);
      } else if (delivery === "problem") {
        const joins = await db
          .selectDistinct({ order: orders })
          .from(orders)
          .innerJoin(schema.shipments, eq(schema.shipments.orderId, orders.id))
          .innerJoin(schema.shippingEvents, eq(schema.shippingEvents.shipmentId, schema.shipments.id))
          .where(
            and(
              eq(orders.status, "enviado"),
              inArray(schema.shippingEvents.status, ["exception", "problema", "failed", "delivery_exception"]),
            ),
          )
          .orderBy(desc(orders.createdAt))
          .limit(200);
        rows = joins.map((j) => j.order);
      } else {
        rows = await db.select().from(orders).orderBy(desc(orders.createdAt)).limit(200);
      }

      const items = await Promise.all(
        rows.map(async (row) => {
          const found = await db
            .select({ name: customers.name, email: customers.email })
            .from(customers)
            .where(eq(customers.id, row.customerId))
            .limit(1);
          return { ...row, customerName: found[0]?.name ?? "Cliente", customerEmail: found[0]?.email ?? "" };
        }),
      );
      reply.send({ items });
    },
  );

  app.post(
    "/api/admin/orders/:id/transition",
    { preHandler: [authMiddleware, adminGuard("orders", "update")] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = orderStatusSchema.safeParse(request.body);
      if (!parsed.success) {
        reply.status(400);
        reply.send({ error: { code: "invalid_input", message: "Dados invÃƒÂ¡lidos" } });
        return;
      }
      const found = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
      const order = found[0];
      if (!order) {
        reply.status(404);
        reply.send({ error: { code: "not_found", message: "Pedido nÃƒÂ£o encontrado" } });
        return;
      }
      if (!canTransition(order.status as OrderStatus, parsed.data.status as OrderStatus)) {
        reply.status(409);
        reply.send({ error: { code: "invalid_transition", message: `TransiÃƒÂ§ÃƒÂ£o ${order.status} Ã¢â€ â€™ ${parsed.data.status} nÃƒÂ£o permitida` } });
        return;
      }

      // "Pago" ÃƒÂ© FATO FINANCEIRO, nÃƒÂ£o decisÃƒÂ£o de painel: o pedido sÃƒÂ³ entra
      // em `pagamento_aprovado` quando existe pagamento aprovado. Sem isso,
      // qualquer operador com `orders:update` liberava envio sem dinheiro.
      if (parsed.data.status === "pagamento_aprovado") {
        const payRows = await db.select().from(payments).where(eq(payments.orderId, id)).limit(1);
        const payment = payRows[0];
        if (!payment || payment.status !== "aprovado") {
          reply.status(409);
          reply.send({
            error: {
              code: "payment_not_approved",
              message: "O pedido sÃƒÂ³ pode ir para 'pago' com um pagamento aprovado no gateway.",
            },
          });
          return;
        }
      }

      // TransiÃƒÂ§ÃƒÂ£o pelo serviÃƒÂ§o central: lock da linha, order_status_history,
      // liberaÃƒÂ§ÃƒÂ£o de estoque no cancelamento e auditoria. A escrita direta
      // em `orders.status` (o caminho anterior) perdia os trÃƒÂªs.
      const actorId = (request as any).user?.sub as string | undefined;
      try {
        const moved = await transitionOrder(db, {
          orderId: id,
          to: parsed.data.status as OrderStatus,
          reason: parsed.data.reason ?? "TransiÃƒÂ§ÃƒÂ£o manual pelo painel",
          actorUserId: actorId ?? undefined,
          actorLabel: (request as any).user?.email ?? "admin",
          ip: request.ip,
        });
        const [current] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
        reply.send({ order: current ?? { ...order, status: parsed.data.status }, moved });
      } catch (err) {
        const status = (err as { status?: number }).status ?? 400;
        reply.status(status);
        reply.send({ error: { code: (err as { code?: string }).code ?? "bad_request", message: err instanceof Error ? err.message : "Erro" } });
      }
    },
  );

  // Admin health Ã¢â‚¬â€ protegido como as demais rotas de admin
  app.get("/api/admin/health", { preHandler: [authMiddleware, adminGuard("dashboard", "read")] }, async (request, reply) => {
    reply.send({ status: "ok" });
  });

  // Notification routes - protegido como as demais rotas de admin
  app.get("/api/admin/notifications", { preHandler: [authMiddleware, adminGuard("dashboard", "read")] }, async (request, reply) => {
    const q = request.query as { unreadOnly?: string; limit?: string };
    const unreadOnly = q.unreadOnly === "true";
    const parsedLimit = q.limit ? parseInt(q.limit, 10) : 50;
    const limit = Number.isFinite(parsedLimit) ? Math.min(200, Math.max(1, parsedLimit)) : 50;
    const rows = await db.select().from(schema.notifications).where(unreadOnly ? isNull(schema.notifications.readAt) : undefined).orderBy(desc(schema.notifications.createdAt)).limit(limit);
    reply.send({ items: rows });
  });

  app.get("/api/admin/notifications/unread-count", { preHandler: [authMiddleware, adminGuard("dashboard", "read")] }, async (request, reply) => {
    const [row] = await db.select({ count: sql`count(*)` }).from(schema.notifications).where(isNull(schema.notifications.readAt));
    reply.send({ count: Number(row?.count ?? 0) });
  });

  app.post("/api/admin/notifications/:id/read", { preHandler: [authMiddleware, adminGuard("dashboard", "update")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await db.update(schema.notifications).set({ readAt: new Date() }).where(eq(schema.notifications.id, id));
    reply.send({ updated: true });
  });

  app.post("/api/admin/notifications/mark-all-read", { preHandler: [authMiddleware, adminGuard("dashboard", "update")] }, async (request, reply) => {
    const rows = await db.update(schema.notifications).set({ readAt: new Date() }).where(isNull(schema.notifications.readAt)).returning();
    reply.send({ updated: rows.length });
  });

  app.delete("/api/admin/notifications/:id", { preHandler: [authMiddleware, adminGuard("dashboard", "delete")] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = await db.delete(schema.notifications).where(eq(schema.notifications.id, id)).returning();
    reply.send({ deleted: result.length > 0 });
  });

  return app;
}

export type { Config };
