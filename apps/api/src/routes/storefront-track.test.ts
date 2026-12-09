// language: TS, file: apps/api/src/routes/storefront-track.test.ts, target: vitest
// Regressão da auditoria 2026-12-09 (Fase 5): rastreamento público —
// statusLabel na resposta, linha do tempo unificada e dados de expedição.
import { describe, it, expect, beforeAll } from "vitest";
import fastify from "fastify";
import cookie from "@fastify/cookie";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import { routes } from "./index.js";

let db: any;
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const testConfig = {
  API_PORT: 4321, API_HOST: "127.0.0.1", NODE_ENV: "test", DATABASE_URL: "", JWT_SECRET: "test-secret-do-not-use-in-production",
  GATEWAY_SECRETS_KEY: "", STORE_URL: "http://localhost:3000", ADMIN_URL: "http://localhost:3001", STORE_NAME: "Airsoft Americana",
  STORE_WHATSAPP: "", GATEWAY_ACTIVE: "sandbox", LOG_LEVEL: "silent", MERCADOPAGO_ACCESS_TOKEN: "", PAGBANK_API_KEY: "",
  CIELO_CLIENT_ID: "", CIELO_CLIENT_SECRET: "", AUTH_LOGIN_MAX: 5, AUTH_LOGIN_WINDOW_MS: 60_000, AUTH_LOGIN_BLOCK_MS: 15 * 60 * 60_000,
  AUTH_REGISTER_MAX: 3, AUTH_REGISTER_WINDOW_MS: 60 * 60_000, AUTH_REGISTER_BLOCK_MS: 24 * 60 * 60_000, AUTH_ADMIN_MAX: 10,
  AUTH_ADMIN_WINDOW_MS: 60_000, AUTH_ADMIN_BLOCK_MS: 15 * 60 * 60_000, RATE_LIMIT_MAX: 600, RATE_LIMIT_WINDOW_MS: 60_000,
  CF_ACCESS_TEAM_DOMAIN: "", CF_ACCESS_AUD: "",
} as any;

async function buildApp() {
  const app = fastify({ bodyLimit: 4 * 1024 * 1024 });
  await app.register(cookie);
  app.decorate("db", db);
  await routes(app, testConfig, db);
  await app.ready();
  return app;
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

describe("rastreamento publico — GET /api/store/orders/track", () => {
  it("retorna 400 quando numero ou e-mail faltam", async () => {
    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/store/orders/track" });
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json().error.code).toBe("invalid_input");
    await app.close();
  });

  it("pedido inexistente responde 404 com mensagem generica (nao revela existencia)", async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: "GET",
      url: `/api/store/orders/track?number=NOPE-${RUN.slice(-4)}&email=${encodeURIComponent("ghost@t.local")}`,
    });
    expect(res.statusCode, res.body).toBe(404);
    expect(res.json().error.code).toBe("not_found");
    expect(res.json().error.message).toBe("Pedido não encontrado");
    await app.close();
  });

  it("e-mail de terceiro nao acessa pedido de outro cliente (404)", async () => {
    const app = await buildApp();
    const [customer] = await db
      .insert(schema.customers)
      .values({ name: "Cliente Track", email: `own-${RUN.slice(-6).toUpperCase()}@t.local`, passwordHash: "hash" } as any)
      .returning();
    const [order] = await db
      .insert(schema.orders)
      .values({
        number: `OWN${RUN.slice(-6).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        customerId: customer!.id,
        status: "pagamento_aprovado",
        subtotalCents: 10000,
        totalCents: 10000,
        addressJson: { recipient: "Cli", zip: "13000000" },
      } as any)
      .returning();
    const res = await app.inject({
      method: "GET",
      url: `/api/store/orders/track?number=${order!.number}&email=${encodeURIComponent(`intruder-${Math.random().toString(36).slice(2, 8)}@t.local`)}`,
    });
    expect(res.statusCode, res.body).toBe(404);
    await app.close();
  });

  it("retorna statusLabel, linha do tempo e dados de expedição do pedido autorizado", async () => {
    const app = await buildApp();
    const email = `trk-${RUN.slice(-6)}@t.local`;
    const [customer] = await db
      .insert(schema.customers)
      .values({ name: "Cliente Track", email, passwordHash: "hash" } as any)
      .returning();
    const [order] = await db
      .insert(schema.orders)
      .values({
        number: `TRK${RUN.slice(-6).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        customerId: customer!.id,
        status: "pagamento_aprovado",
        subtotalCents: 10000,
        totalCents: 10000,
        paymentMethod: "pix",
        addressJson: { recipient: "Cli", zip: "13000000" },
      } as any)
      .returning();
    await db.insert(schema.orderStatusHistory).values({
      orderId: order!.id,
      fromStatus: "aguardando_pagamento",
      toStatus: "pagamento_aprovado",
      reason: "Pagamento aprovado",
      actorType: "system",
      actorSystem: true,
    });
    const [shipment] = await db
      .insert(schema.shipments)
      .values({
        orderId: order!.id,
        carrier: "Correios",
        trackingCode: "ABC123XYZ",
        shippingCents: 0,
        estimatedDays: 8,
        shippedAt: new Date(),
        createdAt: new Date(),
      } as any)
      .returning();
    await db.insert(schema.shippingEvents).values({
      shipmentId: shipment!.id,
      status: "enviado",
      description: "Objeto postado",
      createdAt: new Date(),
    });
    await db.insert(schema.shippingEvents).values({
      shipmentId: shipment!.id,
      status: "exception",
      description: null,
      createdAt: new Date(Date.now() + 1000),
    });

    const res = await app.inject({
      method: "GET",
      url: `/api/store/orders/track?number=${order!.number}&email=${encodeURIComponent(email)}`,
    });
    expect(res.statusCode, res.body).toBe(200);
    const json = res.json();
    expect(json.order.status).toBe("pagamento_aprovado");
    expect(json.order.statusLabel).toBe("Pagamento aprovado");
    expect(json.shipment.trackingCode).toBe("ABC123XYZ");
    expect(json.shipment.trackingUrl).toBe("https://rastreio.correios.com.br/?codigo=ABC123XYZ");
    expect(json.shipment.estimatedDays).toBe(8);
    expect(json.shipment.estimatedDelivery).toBeTruthy();
    expect(Array.isArray(json.timeline)).toBe(true);
    const approved = json.timeline.find((t: any) => t.status === "pagamento_aprovado");
    expect(approved).toBeDefined();
    expect(approved.label).toBe("Pagamento aprovado");
    // Evento de expedição com código do provedor: label comercial, não "exception".
    const exception = json.timeline.find((t: any) => t.status === "exception");
    expect(exception).toBeDefined();
    expect(exception.label).toBe("Problema na entrega");
    expect(Array.isArray(json.events)).toBe(true);
    expect(Array.isArray(json.history)).toBe(true);
    await app.close();
  });

  it("sem envio registrado: shipment null e timeline com apenas o histórico do pedido", async () => {
    const app = await buildApp();
    const email = `trk2-${RUN.slice(-6)}@t.local`;
    const [customer] = await db
      .insert(schema.customers)
      .values({ name: "Cliente Track", email, passwordHash: "hash" } as any)
      .returning();
    const [order] = await db
      .insert(schema.orders)
      .values({
        number: `TRK2${RUN.slice(-6).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        customerId: customer!.id,
        status: "pagamento_aprovado",
        subtotalCents: 10000,
        totalCents: 10000,
        addressJson: { recipient: "Cli", zip: "13000000" },
      } as any)
      .returning();
    await db.insert(schema.orderStatusHistory).values({
      orderId: order!.id,
      fromStatus: "aguardando_pagamento",
      toStatus: "pagamento_aprovado",
      reason: "Pagamento aprovado",
      actorType: "system",
      actorSystem: true,
    });
    const res = await app.inject({
      method: "GET",
      url: `/api/store/orders/track?number=${order!.number}&email=${encodeURIComponent(email)}`,
    });
    expect(res.statusCode, res.body).toBe(200);
    const json = res.json();
    expect(json.shipment).toBeNull();
    expect(Array.isArray(json.timeline)).toBe(true);
    expect(json.timeline.length).toBeGreaterThan(0);
    await app.close();
  });
});
