// language: TS, file: apps/api/src/routes/inventory-admin.test.ts, target: vitest
// Regressão da auditoria 2026-12-09: estoque preso em "Carregando…", CPF em
// texto puro na listagem e produto publicado sem prontidão operacional.
import { describe, it, expect, beforeAll } from "vitest";
import fastify from "fastify";
import cookie from "@fastify/cookie";
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import { hashPassword } from "../lib/crypto.js";
import { createSession } from "../services/sessions.js";
import { csrfGuard, csrfTokenForSession } from "../lib/csrf.js";
import { authMiddleware } from "../middleware/auth.js";
import { registerAdminRoutes } from "./admin.js";
import { routes } from "./index.js";

let db: any;
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function makeAuthed(role: string) {
  const email = `inv-${role}-${RUN}-${Math.random().toString(36).slice(2)}@t.local`;
  const [u] = await db
    .insert(schema.users)
    .values({ email, passwordHash: await hashPassword("Senha123!"), name: role, role, active: true, mfaEnabled: true })
    .returning();
  const s = await createSession(db, { userId: u.id, mfaVerified: true });
  return { userId: u.id, token: s.token, csrf: csrfTokenForSession(s.id) };
}

const testConfig = {
  API_PORT: 4321, API_HOST: "127.0.0.1", NODE_ENV: "test", DATABASE_URL: "", JWT_SECRET: "test-secret-do-not-use-in-production",
  GATEWAY_SECRETS_KEY: "", STORE_URL: "http://localhost:3000", ADMIN_URL: "http://localhost:3001", STORE_NAME: "Airsoft Americana",
  STORE_WHATSAPP: "", GATEWAY_ACTIVE: "sandbox", LOG_LEVEL: "silent", MERCADOPAGO_ACCESS_TOKEN: "", PAGBANK_API_KEY: "",
  CIELO_CLIENT_ID: "", CIELO_CLIENT_SECRET: "", AUTH_LOGIN_MAX: 5, AUTH_LOGIN_WINDOW_MS: 60_000, AUTH_LOGIN_BLOCK_MS: 15 * 60_000,
  AUTH_REGISTER_MAX: 3, AUTH_REGISTER_WINDOW_MS: 60 * 60_000, AUTH_REGISTER_BLOCK_MS: 24 * 60 * 60_000, AUTH_ADMIN_MAX: 10,
  AUTH_ADMIN_WINDOW_MS: 60_000, AUTH_ADMIN_BLOCK_MS: 15 * 60_000, RATE_LIMIT_MAX: 600, RATE_LIMIT_WINDOW_MS: 60_000,
  CF_ACCESS_TEAM_DOMAIN: "", CF_ACCESS_AUD: "",
} as any;

async function buildAppIndex() {
  const app = fastify({ bodyLimit: 4 * 1024 * 1024 });
  await app.register(cookie);
  app.decorate("db", db);
  app.addHook("preHandler", async (req) => {
    if (req.url.startsWith("/api/admin")) await authMiddleware(req as any);
  });
  app.addHook("preHandler", csrfGuard);
  await routes(app, testConfig, db);
  await app.ready();
  return app;
}

async function buildAppAdmin() {
  const app = fastify({ bodyLimit: 4 * 1024 * 1024 });
  await app.register(cookie);
  app.decorate("db", db);
  app.addHook("preHandler", async (req) => {
    if (req.url.startsWith("/api/admin")) await authMiddleware(req as any);
  });
  app.addHook("preHandler", csrfGuard);
  registerAdminRoutes(app, db);
  await app.ready();
  return app;
}

async function seedVariant(opts: { physical: number; reserved?: number; min?: number; priceCents?: number; weightGrams?: number; withImage?: boolean; description?: string; name?: string } = { physical: 0 }) {
  const slug = `invprod-${RUN}-${Math.random().toString(36).slice(2, 7)}`;
  const sku = `INV-${RUN}-${Math.random().toString(36).slice(2, 7)}`;
  const [cat] = await db.select({ id: schema.categories.id }).from(schema.categories).limit(1);
  let categoryId = cat?.id;
  if (!categoryId) {
    const [c] = await db.insert(schema.categories).values({ name: `[DEMO] ${slug}`, slug: `cat-${slug}`, description: "", ageRestricted: false, active: true, position: 0 } as any).returning();
    categoryId = c!.id;
  }
  const [p] = await db.insert(schema.products).values({
    name: opts.name ?? `[DEMO] ${slug}`, slug, shortDescription: "", description: opts.description ?? "d",
    categoryId, ageRestricted: false, featured: false, published: true, condicao: "novo",
  } as any).returning();
  const [v] = await db.insert(schema.productVariants).values({
    productId: p.id, sku, name: "Padrao", priceCents: opts.priceCents ?? 10000, promoPriceCents: null,
    active: true, weightGrams: opts.weightGrams ?? 100,
  } as any).returning();
  const [inv] = await db.insert(schema.inventory).values({
    variantId: v.id, physical: opts.physical, reserved: opts.reserved ?? 0, minQuantity: opts.min ?? 0,
  } as any).returning();
  if (opts.withImage) {
    await db.insert(schema.productImages).values({ productId: p.id, url: "https://example.invalid/x.webp", alt: "x", kind: "image", position: 0 } as any);
  }
  return { product: p, variant: v, inventory: inv };
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

describe("estoque admin (summary/items/movements desacoplados)", () => {
  it("summary agrega físico/reservado/baixo e respeita RBAC", async () => {
    const app = await buildAppIndex();
    const sa = await makeAuthed("superadmin");
    await seedVariant({ physical: 1, reserved: 0, min: 5 }); // baixo
    await seedVariant({ physical: 20, reserved: 5, min: 0 }); // ok
    const before = (await app.inject({ method: "GET", url: "/api/admin/inventory/summary", cookies: { aa_session: sa.token } })).json();
    // sementes acima já entram no "before" — o delta é medido com mais uma linha
    await seedVariant({ physical: 7, reserved: 2, min: 1 });
    const res = await app.inject({ method: "GET", url: "/api/admin/inventory/summary", cookies: { aa_session: sa.token } });
    expect(res.statusCode, res.body).toBe(200);
    const after = res.json();
    expect(after.items).toBe(before.items + 1);
    expect(after.onHand).toBe(before.onHand + 7);
    expect(after.reserved).toBe(before.reserved + 2);
    expect(after.available).toBe(after.onHand - after.reserved);
    expect(after.lowStock).toBeGreaterThanOrEqual(before.lowStock);

    const mk = await makeAuthed("marketing"); // sem inventory:read na matriz
    const denied = await app.inject({ method: "GET", url: "/api/admin/inventory/summary", cookies: { aa_session: mk.token } });
    expect(denied.statusCode).toBe(403);
    await app.close();
  });

  it("items via JOIN traz sku/nome/disponível e filter=low-stock filtra no servidor", async () => {
    const app = await buildAppIndex();
    const sa = await makeAuthed("superadmin");
    const low = await seedVariant({ physical: 2, reserved: 1, min: 5 });
    const ok = await seedVariant({ physical: 50, reserved: 0, min: 0 });
    const all = await app.inject({ method: "GET", url: "/api/admin/inventory", cookies: { aa_session: sa.token } });
    expect(all.statusCode, all.body).toBe(200);
    const found = all.json().items.find((i: any) => i.variantId === low.variant.id);
    expect(found).toMatchObject({ sku: low.variant.sku, available: 1, physical: 2, reserved: 1 });

    const filtered = await app.inject({ method: "GET", url: "/api/admin/inventory?filter=low-stock", cookies: { aa_session: sa.token } });
    const items = filtered.json().items;
    expect(items.some((i: any) => i.variantId === low.variant.id)).toBe(true);
    expect(items.some((i: any) => i.variantId === ok.variant.id)).toBe(false);
    await app.close();
  });

  it("low-stock é estoque acabando; esgotado tem filtro próprio (não conta 0 <= mínimo)", async () => {
    const app = await buildAppIndex();
    const sa = await makeAuthed("superadmin");
    const low = await seedVariant({ physical: 2, reserved: 0, min: 5 }); // disponível 2
    const out = await seedVariant({ physical: 0, reserved: 0, min: 0 }); // esgotado

    const lowList = (await app.inject({ method: "GET", url: "/api/admin/inventory?filter=low-stock", cookies: { aa_session: sa.token } })).json();
    expect(lowList.items.some((i: any) => i.variantId === low.variant.id)).toBe(true);
    expect(lowList.items.some((i: any) => i.variantId === out.variant.id)).toBe(false);

    const outList = (await app.inject({ method: "GET", url: "/api/admin/inventory?filter=out-of-stock", cookies: { aa_session: sa.token } })).json();
    expect(outList.items.some((i: any) => i.variantId === out.variant.id)).toBe(true);
    expect(outList.items.some((i: any) => i.variantId === low.variant.id)).toBe(false);

    const summary = (await app.inject({ method: "GET", url: "/api/admin/inventory/summary", cookies: { aa_session: sa.token } })).json();
    expect(summary.lowStock).toBeGreaterThanOrEqual(1);
    expect(summary.outOfStock).toBeGreaterThanOrEqual(1);
    await app.close();
  });

  it("movements de variante sem histórico responde 200 com items vazio (estado válido, não loading infinito)", async () => {
    const app = await buildAppAdmin();
    const sa = await makeAuthed("superadmin");
    const { variant } = await seedVariant({ physical: 3 });
    const res = await app.inject({ method: "GET", url: `/api/admin/inventory/movements?variantId=${variant.id}&limit=50`, cookies: { aa_session: sa.token } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ items: [] });
    await app.close();
  });
});

describe("expedição — etiqueta e status na mesma transação", () => {
  async function seedOrder(status: string) {
    const email = `ship-${RUN}-${Math.random().toString(36).slice(2, 7)}@t.local`;
    const [customer] = await db.insert(schema.customers).values({ name: "Cli Expedição", email, passwordHash: "hash" } as any).returning();
    const [order] = await db.insert(schema.orders).values({
      number: `PED-${RUN.slice(-8)}${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
      customerId: customer!.id, status, subtotalCents: 10000, totalCents: 10000,
      paymentMethod: "pix", addressJson: { recipient: "Cli", zip: "13000000" },
    } as any).returning();
    return order!;
  }

  it("registra shipment + evento e move preparando_envio → enviado", async () => {
    const app = await buildAppAdmin();
    const sa = await makeAuthed("superadmin");
    const order = await seedOrder("preparando_envio");
    const res = await app.inject({
      method: "POST", url: `/api/admin/orders/${order.id}/shipment`,
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { carrier: "Correios", trackingCode: "AA123BR" },
    });
    expect(res.statusCode, res.body).toBe(201);
    const [reloaded] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(reloaded!.status).toBe("enviado");
    const shipments = await db.select().from(schema.shipments).where(eq(schema.shipments.orderId, order.id));
    expect(shipments).toHaveLength(1);
    expect(shipments[0]!.trackingCode).toBe("AA123BR");
    const events = await db.select().from(schema.shippingEvents).where(eq(schema.shippingEvents.shipmentId, shipments[0]!.id));
    expect(events.length).toBeGreaterThan(0);
    await app.close();
  });

  it("fora de preparando_envio: 409 e nenhuma etiqueta órfã (rollback)", async () => {
    const app = await buildAppAdmin();
    const sa = await makeAuthed("superadmin");
    const order = await seedOrder("separacao");
    const res = await app.inject({
      method: "POST", url: `/api/admin/orders/${order.id}/shipment`,
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { carrier: "Correios", trackingCode: "BB999BR" },
    });
    expect(res.statusCode, res.body).toBe(409);
    const shipments = await db.select().from(schema.shipments).where(eq(schema.shipments.orderId, order.id));
    expect(shipments).toHaveLength(0);
    const [reloaded] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(reloaded!.status).toBe("separacao");
    await app.close();
  });
});

describe("dashboard — contadores dos cartões principais", () => {
  it("expõe pedidos aguardando pagamento e produtos publicados sem foto", async () => {
    const app = await buildAppIndex();
    const sa = await makeAuthed("superadmin");
    const res = await app.inject({ method: "GET", url: "/api/admin/metrics", cookies: { aa_session: sa.token } });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.ordersPending).toBeGreaterThanOrEqual(0);
    expect(body.ordersPaid).toBeGreaterThanOrEqual(0);
    expect(body.ordersPaid).toBe(body.ordersApproved);
    expect(body.productsNoImage).toBeGreaterThanOrEqual(0);
    expect(body.period).toBe("today");
    expect(typeof body.generatedAt).toBe("string");
    await app.close();
  });
});

describe("clientes admin — CPF/telefone mascarados", () => {
  it("listagem nunca expõe CPF completo nem telefone completo", async () => {
    const app = await buildAppIndex();
    const sa = await makeAuthed("superadmin");
    const email = `cpf-${RUN}@t.local`;
    await db.insert(schema.customers).values({ name: "Cliente Teste", email, cpf: "40856273848", phone: "19984504992" } as any);
    const res = await app.inject({ method: "GET", url: `/api/admin/customers?q=${encodeURIComponent(email)}`, cookies: { aa_session: sa.token } });
    expect(res.statusCode, res.body).toBe(200);
    const item = res.json().items.find((c: any) => c.email === email);
    expect(item).toBeDefined();
    expect(item.cpf).toBe("***.***.***-48");
    expect(item.phone).toContain("****");
    expect(res.body).not.toContain("40856273848");
    expect(res.body).not.toContain("98450");
    await app.close();
  });
});

describe("produtos admin — nome decodificado e prontidão operacional", () => {
  it("decodifica entidades HTML e calcula readiness a partir dos dados reais", async () => {
    const app = await buildAppIndex();
    const sa = await makeAuthed("superadmin");
    const incomplete = await seedVariant({ physical: 0, priceCents: 0, weightGrams: 0, description: "", name: "G&#038;G [DEMO]" });
    // shortDescription vazia + description vazia semeadas acima via opts
    const complete = await seedVariant({ physical: 4, priceCents: 5000, weightGrams: 800, description: "Completo", withImage: true });

    const res = await app.inject({ method: "GET", url: "/api/admin/products", cookies: { aa_session: sa.token } });
    expect(res.statusCode, res.body).toBe(200);
    const items = res.json().items;
    const inc = items.find((p: any) => p.id === incomplete.product.id);
    expect(inc.name).toBe("G&G [DEMO]");
    expect(inc.readiness.ready).toBe(false);
    expect(inc.readiness.missing).toEqual(expect.arrayContaining(["hasImage", "hasPrice", "hasShippingData", "hasDescription"]));
    expect(inc.variants[0].stock).toMatchObject({ physical: 0, available: 0 });

    const comp = items.find((p: any) => p.id === complete.product.id);
    expect(comp.readiness).toEqual({ ready: true, missing: [] });
    expect(comp.imageCount).toBe(1);
    await app.close();
  });
});
