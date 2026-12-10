// language: TS, file: apps/api/src/routes/melhor-envio-webhook.test.ts, target: vitest + PGlite
/**
 * Webhook do Melhor Envio (X-ME-Signature, HMAC-SHA256):
 * - assinatura válida aplica o evento (aguarda etiqueta → atualiza + timeline);
 * - reentrega do mesmo corpo é idempotente (nada duplica);
 * - delivered move o pedido enviado → entregue;
 * - assinatura inválida → 401 e nada é gravado;
 * - etiqueta desconhecida fica pendente (shipment_not_found), nunca fingida.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { and, eq, like } from "drizzle-orm";
import { createServer } from "../../index.js";
import { getDb, schema, type Db } from "../db/index.js";
import { migrate } from "../db/migrate.js";

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const WEBHOOK_SECRET = `me-hook-${RUN}`;

let db: Db;
let app: Awaited<ReturnType<typeof createServer>>;

function sign(rawBody: string): string {
  return crypto.createHmac("sha256", WEBHOOK_SECRET).update(rawBody, "utf8").digest("base64");
}

/** event_id determinístico gravado em shipping_webhook_events (sha256 do corpo). */
function eventIdOf(rawBody: string): string {
  return crypto.createHash("sha256").update(rawBody, "utf8").digest("hex");
}

async function postWebhook(rawBody: string, signatureHeader?: string) {
  return app.inject({
    method: "POST",
    url: "/api/webhooks/melhor-envio",
    headers: {
      "content-type": "application/json",
      ...(signatureHeader === undefined ? { "x-me-signature": sign(rawBody) } : { "x-me-signature": signatureHeader }),
    },
    payload: rawBody,
  });
}

async function seedEnviadoOrderWithLabel(providerOrderId: string) {
  const suffix = crypto.randomUUID().slice(0, 8);
  const [customer] = await db
    .insert(schema.customers)
    .values({ name: "Cliente ME", email: `me-${RUN}-${suffix}@t.local`, passwordHash: "hash" } as any)
    .returning();
  const [order] = await db
    .insert(schema.orders)
    .values({
      number: `ME${Date.now().toString(36).toUpperCase()}${suffix.slice(0, 4).toUpperCase()}`,
      customerId: customer!.id,
      status: "enviado",
      totalCents: 10000,
      subtotalCents: 10000,
      paymentMethod: "pix",
      addressJson: { recipient: "Cliente ME", zip: "13466060" },
    } as any)
    .returning();
  const [shipment] = await db
    .insert(schema.shipments)
    .values({
      orderId: order!.id,
      carrier: "Correios PAC",
      shippingCents: 2500,
      provider: "melhor_envio",
      providerOrderId,
      labelId: providerOrderId,
      externalStatus: "gerada",
    } as any)
    .returning();
  return { order: order!, shipment: shipment! };
}

function meBody(event: string, id: string, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    event,
    data: {
      id,
      protocol: `ORD-${id}`,
      status: event.replace(/^order\./, ""),
      tracking: null,
      self_tracking: null,
      created_at: new Date().toISOString(),
      ...extra,
    },
  });
}

beforeAll(async () => {
  process.env.MELHOR_ENVIO_WEBHOOK_SECRET = WEBHOOK_SECRET;
  db = await getDb();
  await migrate(db);
  app = await createServer();
  await app.ready();
});

afterAll(() => {
  delete process.env.MELHOR_ENVIO_WEBHOOK_SECRET;
});

describe("POST /api/webhooks/melhor-envio", () => {
  it("assinatura inválida → 401 e nada é gravado", async () => {
    const { shipment } = await seedEnviadoOrderWithLabel(`ME-INV-${RUN}`);
    const body = meBody("order.posted", `ME-INV-${RUN}`, { tracking: "AA000BR" });
    const res = await postWebhook(body, "aW52YWxpZA==");
    expect(res.statusCode).toBe(401);
    const events = await db
      .select()
      .from(schema.shippingWebhookEvents)
      .where(eq(schema.shippingWebhookEvents.eventId, eventIdOf(body)));
    expect(events).toHaveLength(0);
    const [s] = await db.select().from(schema.shipments).where(eq(schema.shipments.id, shipment.id));
    expect(s!.trackingCode).toBeNull();
  });

  it("ping de teste do painel sem assinatura responde 200 sem gravar nada", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/webhooks/melhor-envio",
      headers: { "content-type": "application/json" },
      payload: "{}",
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().test).toBe(true);
    const events = await db
      .select()
      .from(schema.shippingWebhookEvents)
      .where(eq(schema.shippingWebhookEvents.eventId, eventIdOf("{}")));
    expect(events).toHaveLength(0);
  });

  it("ping com evento desconhecido (formato do painel) também responde 200; evento real sem assinatura segue 401", async () => {
    const ping = await app.inject({
      method: "POST",
      url: "/api/webhooks/melhor-envio",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ event: "PING", data: {} }),
    });
    expect(ping.statusCode, ping.body).toBe(200);
    expect(ping.json().test).toBe(true);

    const unsignedReal = await app.inject({
      method: "POST",
      url: "/api/webhooks/melhor-envio",
      headers: { "content-type": "application/json" },
      payload: meBody("order.posted", `ME-UNSIGNED-${RUN}`, { tracking: "AA999BR" }),
    });
    expect(unsignedReal.statusCode, unsignedReal.body).toBe(401);
  });

  it("ping assinado fora do formato de evento real responde 200 sem gravar nada", async () => {
    const res = await postWebhook(JSON.stringify({ event: "ping" }));
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().test).toBe(true);
    const events = await db
      .select()
      .from(schema.shippingWebhookEvents)
      .where(eq(schema.shippingWebhookEvents.eventId, eventIdOf(JSON.stringify({ event: "ping" }))));
    expect(events).toHaveLength(0);
  });

  it("order.posted aplica código de rastreio, status e evento na timeline", async () => {
    const meId = `ME-POST-${RUN}`;
    const { order, shipment } = await seedEnviadoOrderWithLabel(meId);
    const body = meBody("order.posted", meId, { tracking: "AA123BR", tracking_url: "https://melhorrastreio.com.br/rastreio/AA123BR", posted_at: new Date().toISOString() });

    const res = await postWebhook(body);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, applied: true });

    const [s] = await db.select().from(schema.shipments).where(eq(schema.shipments.id, shipment.id));
    expect(s!.trackingCode).toBe("AA123BR");
    expect(s!.trackingUrl).toContain("AA123BR");
    expect(s!.externalStatus).toBe("posted");
    expect(s!.shippedAt).not.toBeNull();

    const events = await db.select().from(schema.shippingEvents).where(eq(schema.shippingEvents.shipmentId, shipment.id));
    expect(events.map((e) => e.status)).toContain("postada");

    // Pedido continua "enviado" — posted não muda o status do pedido.
    const [o] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(o!.status).toBe("enviado");
  });

  it("reentrega do mesmo corpo é idempotente (sem duplicar evento/evento de timeline)", async () => {
    const meId = `ME-IDEM-${RUN}`;
    const { shipment } = await seedEnviadoOrderWithLabel(meId);
    const body = meBody("order.posted", meId, { tracking: "BB111BR", posted_at: new Date().toISOString() });

    const first = await postWebhook(body);
    const second = await postWebhook(body);
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ ok: true, duplicate: true });

    const events = await db
      .select()
      .from(schema.shippingWebhookEvents)
      .where(eq(schema.shippingWebhookEvents.eventId, eventIdOf(body)));
    expect(events).toHaveLength(1);
    const timeline = await db.select().from(schema.shippingEvents).where(eq(schema.shippingEvents.shipmentId, shipment.id));
    expect(timeline).toHaveLength(1);
  });

  it("order.delivered move o pedido enviado → entregue e notifica", async () => {
    const meId = `ME-DELIV-${RUN}`;
    const { order } = await seedEnviadoOrderWithLabel(meId);
    const body = meBody("order.delivered", meId, { delivered_at: new Date().toISOString() });

    const res = await postWebhook(body);
    expect(res.statusCode, res.body).toBe(200);

    const [o] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(o!.status).toBe("entregue");
    const [s] = await db.select().from(schema.shipments).where(eq(schema.shipments.orderId, order.id));
    expect(s!.deliveredAt).not.toBeNull();

    // Alerta de entrega registrado no outbox para o cliente (escopo: este pedido).
    const alerts = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.kind, "order.entregue"), like(schema.notifications.body, `%${order.number}%`)));
    expect(alerts.length).toBeGreaterThanOrEqual(1);
  });

  it("etiqueta desconhecida fica pendente com shipment_not_found (nada aplicado)", async () => {
    const body = meBody("order.posted", `ME-UNKNOWN-${RUN}`, { tracking: "ZZ999BR" });
    const res = await postWebhook(body);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, applied: false, reason: "shipment_not_found" });
    const [evt] = await db
      .select()
      .from(schema.shippingWebhookEvents)
      .where(eq(schema.shippingWebhookEvents.eventId, eventIdOf(body)));
    expect(evt!.processedAt).toBeNull();
    expect(evt!.lastError).toBe("shipment_not_found");
  });

  it("sem secret configurado responde 503 (fail-closed, nada é aceito)", async () => {
    const saved = process.env.MELHOR_ENVIO_WEBHOOK_SECRET;
    const savedClient = process.env.MELHOR_ENVIO_CLIENT_SECRET;
    delete process.env.MELHOR_ENVIO_WEBHOOK_SECRET;
    delete process.env.MELHOR_ENVIO_CLIENT_SECRET;
    try {
      const body = meBody("order.posted", `ME-NOSECRET-${RUN}`, {});
      const res = await app.inject({
        method: "POST",
        url: "/api/webhooks/melhor-envio",
        headers: { "content-type": "application/json", "x-me-signature": sign(body) },
        payload: body,
      });
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe("webhook_not_configured");
    } finally {
      process.env.MELHOR_ENVIO_WEBHOOK_SECRET = saved;
      if (savedClient !== undefined) process.env.MELHOR_ENVIO_CLIENT_SECRET = savedClient;
    }
  });

  it("payload malformado → 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/webhooks/melhor-envio",
      headers: { "content-type": "application/json", "x-me-signature": sign("{not-json") },
      payload: "{not-json",
    });
    expect(res.statusCode).toBe(400);
  });
});
