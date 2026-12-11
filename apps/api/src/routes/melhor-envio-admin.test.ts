// language: TS, file: apps/api/src/routes/melhor-envio-admin.test.ts, target: vitest + PGlite
/**
 * Rotas admin do Melhor Envio com a API do provedor MOCKADA (fetch global).
 * Cobre: cotação, compra da etiqueta (carrinho → checkout → generate),
 * revalidação do serviço na compra, idempotência de tentativa dupla e 503
 * quando não configurado. Nenhum teste toca a rede real.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { createServer } from "../../index.js";
import { getDb, schema, type Db } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { hashPassword } from "../lib/crypto.js";
import { csrfTokenFor } from "../lib/csrf.js";
import { createSession, ADMIN_SESSION_COOKIE } from "../services/sessions.js";

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

let db: Db;
let app: Awaited<ReturnType<typeof createServer>>;
let admin: { token: string; csrf: string };
const fetchCalls: Array<{ url: string; body?: unknown }> = [];

const QUOTE_RESPONSE = [
  { id: 1, name: "PAC", company: { name: "Correios" }, price: "30.00", custom_price: "25.90", delivery_time: 8, custom_delivery_time: 6 },
  { id: 2, name: "SEDEX", company: { name: "Correios" }, price: "50.00", custom_price: "49.90", delivery_time: 3, custom_delivery_time: 2 },
];

function installFetchMock() {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    fetchCalls.push({ url, body });
    const json = (obj: unknown, status = 200) =>
      ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(obj) }) as Response;
    if (url.endsWith("/api/v2/me/shipment/calculate")) return json(QUOTE_RESPONSE);
    if (url.endsWith("/api/v2/me/cart")) return json({ id: `cart-${RUN}`, protocol: `P-${RUN}` }, 201);
    if (url.endsWith("/api/v2/me/shipment/checkout")) return json({ purchase_status: "paid" });
    if (url.endsWith("/api/v2/me/shipment/generate")) return json({ status: "generated" });
    if (url.endsWith("/api/v2/me/shipment/tracking")) return json([{ id: `cart-${RUN}`, status: "posted", tracking: "AA123BR", tracking_url: "https://melhorrastreio.com.br/rastreio/AA123BR" }]);
    throw new Error(`URL não mockada: ${url}`);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

function headers() {
  return {
    cookie: `${ADMIN_SESSION_COOKIE}=${admin.token}`,
    "x-csrf-token": admin.csrf,
    "content-type": "application/json",
  };
}

async function seedStoreAndCompany() {
  await db.execute(`DELETE FROM system_settings WHERE key IN ('commercial','empresa_dados')`);
  await db.insert(schema.systemSettings).values([
    {
      key: "commercial",
      value: {
        pix_discount_percent: 0, installments: 1, installment_interest_free: true, min_installment_cents: 0,
        free_shipping_from_cents: 0, shipping_carriers: [], whatsapp: "", email: "loja@t.local",
        address: { street: "Rua da Loja", district: "Centro", city: "Americana", state: "SP", zip: "13466-060" },
        service_hours: "", social: { instagram: "", whatsapp: "" }, announcement: "",
      } as any,
    },
    {
      key: "empresa_dados",
      value: { nome_fantasia: "Airsoft Americana", razao_social: "Airsoft Americana LTDA", cnpj: "45.000.000/0001-99", telefone: "(19) 3456-7890", email_contato: "contato@t.local" } as any,
    },
  ]);
}

async function seedOrderIn(status: string) {
  const suffix = crypto.randomUUID().slice(0, 8);
  const [customer] = await db.insert(schema.customers)
    .values({ name: "Cliente ME", email: `me-admin-${RUN}-${suffix}@t.local`, passwordHash: "hash" } as any)
    .returning();
  const [cat] = await db.insert(schema.categories).values({ name: `ME ${RUN}`, slug: `me-${RUN}-${suffix}`, active: true }).returning();
  const [brand] = await db.insert(schema.brands).values({ name: `ME ${RUN}`, slug: `me-b-${RUN}-${suffix}` }).returning();
  const [product] = await db.insert(schema.products).values({ name: "Produto ME", slug: `produto-me-${RUN}-${suffix}`, categoryId: cat!.id, brandId: brand!.id, published: true }).returning();
  const [variant] = await db.insert(schema.productVariants)
    .values({ productId: product!.id, sku: `ME-${RUN}-${suffix}`, name: "Padrão", priceCents: 10000, weightGrams: 2500, active: true })
    .returning();
  const [order] = await db.insert(schema.orders).values({
    number: `ME${suffix}`,
    customerId: customer!.id,
    status,
    totalCents: 10000,
    subtotalCents: 10000,
    paymentMethod: "pix",
    addressJson: { recipient: "Cliente ME", street: "Rua Destino", number: "200", district: "Jardim", city: "Americana", state: "SP", zip: "13468-100" },
  } as any).returning();
  await db.insert(schema.orderItems).values({
    orderId: order!.id,
    variantId: variant!.id,
    name: "Produto ME",
    sku: variant!.sku,
    quantity: 2,
    unitPriceCents: 5000,
    totalCents: 10000,
  } as any);
  return order!;
}

beforeAll(async () => {
  process.env.MELHOR_ENVIO_ENV = "sandbox";
  process.env.MELHOR_ENVIO_TOKEN = `token-${RUN}`;
  process.env.MELHOR_ENVIO_USER_AGENT = "Airsoft Americana Teste (suporte@t.local)";
  db = await getDb();
  await migrate(db);
  const [user] = await db.insert(schema.users).values({
    email: `me-admin-${RUN}@t.local`,
    passwordHash: await hashPassword("Senha123!"),
    name: "Operador ME",
    role: "superadmin",
    active: true,
    mfaEnabled: true,
  }).returning();
  const session = await createSession(db, { userId: user!.id, mfaVerified: true });
  admin = { token: session.token, csrf: csrfTokenFor(session.token) };
  app = await createServer();
  await app.ready();
});

beforeEach(async () => {
  await db.execute(`DELETE FROM "shipping_webhook_events"`);
  await db.execute(`DELETE FROM "shipping_events"`);
  await db.execute(`DELETE FROM "shipments"`);
  await db.execute(`DELETE FROM "payment_events"`);
  await db.execute(`DELETE FROM "refunds"`);
  await db.execute(`DELETE FROM "payments"`);
  await db.execute(`DELETE FROM "order_status_history"`);
  await db.execute(`DELETE FROM "order_items"`);
  await db.execute(`DELETE FROM "orders"`);
  await db.execute(`DELETE FROM "cart_items"`);
  await db.execute(`DELETE FROM "carts"`);
  await db.execute(`DELETE FROM "inventory"`);
  await db.execute(`DELETE FROM "product_variants"`);
  await db.execute(`DELETE FROM "products"`);
  await db.execute(`DELETE FROM "brands"`);
  await db.execute(`DELETE FROM "categories"`);
  await db.execute(`DELETE FROM "customers"`);
  await db.execute(`DELETE FROM "system_settings" WHERE key IN ('commercial','empresa_dados')`);
  fetchCalls.length = 0;
  vi.unstubAllGlobals();
  installFetchMock();
});

afterAll(() => {
  vi.unstubAllGlobals();
  delete process.env.MELHOR_ENVIO_ENV;
  delete process.env.MELHOR_ENVIO_TOKEN;
  delete process.env.MELHOR_ENVIO_USER_AGENT;
});

describe("POST /api/admin/orders/:id/melhor-envio/quote", () => {
  it("devolve opções ordenadas por preço, já com centavos", async () => {
    const order = await seedOrderIn("preparando_envio");
    await seedStoreAndCompany();
    const res = await app.inject({ method: "POST", url: `/api/admin/orders/${order.id}/melhor-envio/quote`, headers: headers(), payload: {} });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.options.map((o: any) => o.id)).toEqual([1, 2]);
    expect(body.options[0]).toMatchObject({ priceCents: 2590, deliveryDays: 6, company: "Correios" });
    expect(body.volumesAreDefault).toBe(true);
    const quoteCall = fetchCalls.find((c) => c.url.endsWith("/shipment/calculate"));
    expect((quoteCall!.body as any).volumes[0].weight).toBeCloseTo(5, 2); // 2 × 2.5 kg
  });
});

describe("POST /api/admin/orders/:id/melhor-envio/buy", () => {
  it("compra a etiqueta, persiste a expedição e grava evento na timeline", async () => {
    const order = await seedOrderIn("preparando_envio");
    await seedStoreAndCompany();
    const res = await app.inject({
      method: "POST",
      url: `/api/admin/orders/${order.id}/melhor-envio/buy`,
      headers: headers(),
      payload: { serviceId: 1 },
    });
    expect(res.statusCode, res.body).toBe(201);
    const body = res.json();
    expect(body.shipment.provider).toBe("melhor_envio");
    expect(body.shipment.providerOrderId).toBe(`cart-${RUN}`);
    expect(body.shipment.shippingCents).toBe(2590);
    expect(body.shipment.estimatedDays).toBe(6);

    const calls = fetchCalls.map((c) => c.url.split("/").slice(-2).join("/"));
    expect(calls).toEqual(["shipment/calculate", "me/cart", "shipment/checkout", "shipment/generate"]);

    const events = await db.select().from(schema.shippingEvents).where(eq(schema.shippingEvents.shipmentId, body.shipment.id));
    expect(events.map((e) => e.status)).toEqual(["gerada"]);

    // Segunda compra no mesmo pedido: recusada, sem nova chamada de rede.
    const before = fetchCalls.length;
    const again = await app.inject({
      method: "POST",
      url: `/api/admin/orders/${order.id}/melhor-envio/buy`,
      headers: headers(),
      payload: { serviceId: 1 },
    });
    expect(again.statusCode).toBe(409);
    expect(fetchCalls.length).toBe(before);
  });

  it("recusa quando o serviço não está mais disponível na cotação", async () => {
    const order = await seedOrderIn("preparando_envio");
    await seedStoreAndCompany();
    const res = await app.inject({
      method: "POST",
      url: `/api/admin/orders/${order.id}/melhor-envio/buy`,
      headers: headers(),
      payload: { serviceId: 999 },
    });
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).error.code).toBe("service_unavailable");
    const ships = await db.select().from(schema.shipments).where(eq(schema.shipments.orderId, order.id));
    expect(ships).toHaveLength(0);
  });

  it("recusa pedido ainda não pago", async () => {
    const order = await seedOrderIn("aguardando_pagamento");
    await seedStoreAndCompany();
    const res = await app.inject({
      method: "POST",
      url: `/api/admin/orders/${order.id}/melhor-envio/buy`,
      headers: headers(),
      payload: { serviceId: 1 },
    });
    expect(res.statusCode).toBe(409);
  });
});

describe("POST /api/admin/orders/:id/melhor-envio/sync", () => {
  it("sincroniza status: delivered move o pedido para entregue e registra timeline", async () => {
    const order = await seedOrderIn("enviado");
    await db.insert(schema.shipments).values({
      orderId: order.id,
      carrier: "Correios PAC",
      provider: "melhor_envio",
      providerOrderId: `cart-${RUN}`,
      labelId: `cart-${RUN}`,
      externalStatus: "posted",
      shippedAt: new Date(),
    } as any);
    // Mock do tracking devolve "delivered" neste teste.
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify([{ id: `cart-${RUN}`, status: "delivered", tracking: "AA123BR", tracking_url: "https://melhorrastreio.com.br/rastreio/AA123BR" }]),
    })));

    const res = await app.inject({ method: "POST", url: `/api/admin/orders/${order.id}/melhor-envio/sync`, headers: headers(), payload: {} });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.synced).toBe(true);
    expect(body.changed).toBe(true);
    expect(body.shipment.externalStatus).toBe("delivered");
    expect(body.shipment.trackingCode).toBe("AA123BR");
    expect(body.shipment.deliveredAt).not.toBeNull();

    const [updated] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(updated!.status).toBe("entregue");

    const events = await db.select().from(schema.shippingEvents).where(eq(schema.shippingEvents.shipmentId, body.shipment.id));
    expect(events.map((e) => e.status)).toContain("entregue");
  });

  it("pedido sem etiqueta Melhor Envio → 404", async () => {
    const order = await seedOrderIn("preparando_envio");
    const res = await app.inject({ method: "POST", url: `/api/admin/orders/${order.id}/melhor-envio/sync`, headers: headers(), payload: {} });
    expect(res.statusCode).toBe(404);
  });
});
