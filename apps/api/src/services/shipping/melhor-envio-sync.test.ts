// language: TS, file: apps/api/src/services/shipping/melhor-envio-sync.test.ts, target: vitest + PGlite
/**
 * Sincronização periódica (rede de proteção do webhook):
 * - sem token: no-op configurado como desligado (nunca finge sucesso);
 * - etiqueta "em trânsito" que vira "delivered" → pedido entregue + timeline;
 * - nada muda → nenhuma linha de timeline nova (idempotente por status).
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, schema, type Db } from "../../db/index.js";
import { migrate } from "../../db/migrate.js";
import { syncMelhorEnvioInTransit } from "./melhor-envio-sync.js";

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
let db: Db;

async function seedEnviado(status = "posted") {
  const suffix = crypto.randomUUID().slice(0, 8);
  const [customer] = await db
    .insert(schema.customers)
    .values({ name: "Cliente Sync", email: `sync-${RUN}-${suffix}@t.local`, passwordHash: "hash" } as any)
    .returning();
  const [order] = await db
    .insert(schema.orders)
    .values({
      number: `SY${suffix}`,
      customerId: customer!.id,
      status: "enviado",
      totalCents: 5000,
      subtotalCents: 5000,
      paymentMethod: "pix",
      addressJson: { recipient: "Sync", zip: "13466060" },
    } as any)
    .returning();
  const providerOrderId = `cart-${RUN}-${suffix}`;
  const [shipment] = await db
    .insert(schema.shipments)
    .values({
      orderId: order!.id,
      carrier: "Correios PAC",
      provider: "melhor_envio",
      providerOrderId,
      labelId: providerOrderId,
      externalStatus: status,
      trackingCode: "AA111BR",
      shippedAt: new Date(),
    } as any)
    .returning();
  return { order: order!, shipment: shipment!, providerOrderId };
}

function stubTracking(body: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify(body) })),
  );
}

beforeAll(async () => {
  process.env.MELHOR_ENVIO_ENV = "sandbox";
  process.env.MELHOR_ENVIO_TOKEN = `token-${RUN}`;
  db = await getDb();
  await migrate(db);
});

beforeEach(async () => {
  await db.execute(`DELETE FROM "shipping_webhook_events"`);
  await db.execute(`DELETE FROM "shipping_events"`);
  await db.execute(`DELETE FROM "shipments"`);
  await db.execute(`DELETE FROM "payment_events"`);
  await db.execute(`DELETE FROM "payments"`);
  await db.execute(`DELETE FROM "order_status_history"`);
  await db.execute(`DELETE FROM "order_items"`);
  await db.execute(`DELETE FROM "orders"`);
  await db.execute(`DELETE FROM "customers"`);
  vi.unstubAllGlobals();
  process.env.MELHOR_ENVIO_TOKEN = `token-${RUN}`;
});

afterAll(() => {
  vi.unstubAllGlobals();
  delete process.env.MELHOR_ENVIO_ENV;
  delete process.env.MELHOR_ENVIO_TOKEN;
});

describe("syncMelhorEnvioInTransit", () => {
  it("sem token configurado é no-op declarado", async () => {
    delete process.env.MELHOR_ENVIO_TOKEN;
    const result = await syncMelhorEnvioInTransit(db);
    expect(result).toMatchObject({ configured: false, checked: 0, updated: 0 });
  });

  it("etiqueta delivered move pedido para entregue e registra timeline", async () => {
    const { order, providerOrderId } = await seedEnviado("posted");
    stubTracking([{ id: providerOrderId, status: "delivered", tracking: "AA123BR", tracking_url: "https://melhorrastreio.com.br/rastreio/AA123BR" }]);

    const result = await syncMelhorEnvioInTransit(db);
    expect(result).toMatchObject({ configured: true, checked: 1, updated: 1, delivered: 1, errors: [] });

    const [updated] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(updated!.status).toBe("entregue");
    const [shipment] = await db.select().from(schema.shipments).where(eq(schema.shipments.orderId, order.id));
    expect(shipment!.trackingCode).toBe("AA123BR");
    expect(shipment!.deliveredAt).not.toBeNull();
    const events = await db.select().from(schema.shippingEvents).where(eq(schema.shippingEvents.shipmentId, shipment!.id));
    expect(events.map((e) => e.status)).toContain("entregue");
  });

  it("sem mudança de status não duplica timeline", async () => {
    const { providerOrderId } = await seedEnviado("posted");
    stubTracking([{ id: providerOrderId, status: "posted", tracking: "AA111BR" }]);

    const first = await syncMelhorEnvioInTransit(db);
    expect(first.updated).toBe(0);
    const [shipment] = await db.select().from(schema.shipments);
    const events = await db.select().from(schema.shippingEvents).where(eq(schema.shippingEvents.shipmentId, shipment!.id));
    expect(events).toHaveLength(0);
  });
});
