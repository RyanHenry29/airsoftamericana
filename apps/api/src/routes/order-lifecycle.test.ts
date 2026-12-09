// language: TS, file: apps/api/src/routes/order-lifecycle.test.ts, target: vitest + PGlite
/**
 * Ciclo de vida COMPLETO do pedido sandbox, pela API HTTP:
 *
 *   checkout → reserva de estoque → webhook de pagamento (assinado)
 *   → aprovação → separação → preparação → etiqueta/expedição
 *   → envio com baixa física → entrega → histórico completo.
 *
 * Cobre também a idempotência do webhook (mesma entrega duas vezes = um
 * evento) e o cancelamento antes do envio (reserva devolvida).
 *
 * SEM REDE e SEM pagamento real: o gateway é o SandboxAdapter in-memory.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import crypto from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { createServer } from "../../index.js";
import { getDb, schema, type Db } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { handleCheckout } from "../services/checkout.js";
import { hashPassword } from "../lib/crypto.js";
import { csrfTokenFor } from "../lib/csrf.js";
import { createSession, ADMIN_SESSION_COOKIE } from "../services/sessions.js";
import { resetSandboxCharges } from "../services/payments/sandbox.js";
import type { CheckoutInput } from "@airsoft/shared";

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const SANDBOX_SECRET = "sandbox-secret";

let db: Db;
let app: Awaited<ReturnType<typeof createServer>>;
let admin: { token: string; csrf: string };

async function clearTables() {
  for (const table of [
    "payment_events",
    "idempotency_keys",
    "refunds",
    "chargebacks",
    "payments",
    "shipping_events",
    "shipments",
    "fraud_review_events",
    "fraud_assessments",
    "order_status_history",
    "order_items",
    "orders",
    "inventory_movements",
    "cart_items",
    "carts",
    "inventory",
    "product_images",
    "product_specs",
    "related_products",
    "product_variants",
    "products",
    "gateway_configs",
    "order_volume_limits",
  ]) {
    await db.execute(`DELETE FROM "${table}"`).catch(() => {});
  }
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `ciclo-${RUN}@t.local`,
      passwordHash: await hashPassword("Senha123!"),
      name: "Operador Ciclo",
      role: "superadmin",
      active: true,
      mfaEnabled: true,
    })
    .returning();
  const session = await createSession(db, { userId: user!.id, mfaVerified: true });
  admin = { token: session.token, csrf: csrfTokenFor(session.token) };
  app = await createServer();
  await app.ready();
});

beforeEach(async () => {
  await clearTables();
  resetSandboxCharges();
});

function address() {
  return {
    recipient: "Cliente Ciclo",
    zip: "13000000",
    street: "Rua Teste",
    number: "100",
    complement: "",
    neighborhood: "Centro",
    city: "Americana",
    state: "SP",
    country: "BR",
  };
}

async function seedCustomer(): Promise<string> {
  const suffix = crypto.randomUUID().slice(0, 8);
  const [customer] = await db
    .insert(schema.customers)
    .values({
      name: "Cliente Ciclo",
      email: `ciclo-cliente-${RUN}-${suffix}@t.local`,
      passwordHash: "hash",
      cpf: "12345678901",
      phone: "19999999999",
      bornAt: new Date("1990-01-01T00:00:00.000Z"),
      ageVerifiedAt: new Date(),
    })
    .returning();
  return customer!.id;
}

async function seedVariant(physical = 10) {
  const suffix = crypto.randomUUID().slice(0, 8);
  const [cat] = await db.insert(schema.categories).values({ name: "Ciclo", slug: `ciclo-${RUN}-${suffix}`, active: true }).returning();
  const [brand] = await db.insert(schema.brands).values({ name: "Ciclo", slug: `ciclo-marca-${RUN}-${suffix}` }).returning();
  const [product] = await db
    .insert(schema.products)
    .values({ name: "Produto Ciclo", slug: `produto-ciclo-${RUN}-${suffix}`, categoryId: cat!.id, brandId: brand!.id, published: true })
    .returning();
  const [variant] = await db
    .insert(schema.productVariants)
    .values({ productId: product!.id, sku: `CICLO-${RUN}-${suffix}`, name: "Padrão", priceCents: 10000, active: true })
    .returning();
  await db.insert(schema.inventory).values({ variantId: variant!.id, physical, reserved: 0, minQuantity: 0 });
  return variant!;
}

async function seedSandboxGateway() {
  await db.insert(schema.gatewayConfigs).values({
    id: crypto.randomUUID(),
    provider: "sandbox",
    enabled: true,
    isDefault: true,
    methods: ["pix", "cartao", "boleto"],
    pixDiscountPercent: 0,
  });
}

async function checkout(quantity: number) {
  const customerId = await seedCustomer();
  const variant = await seedVariant();
  await seedSandboxGateway();
  const result = await handleCheckout(
    db,
    {
      items: [{ variantId: variant.id, quantity }],
      address: address(),
      paymentMethod: "pix",
      acceptedTerms: true,
      ageConfirmed: true,
    } as CheckoutInput,
    { customerId, ip: "127.0.0.1", correlationId: `ciclo-${RUN}` },
  );
  const [payment] = await db.select().from(schema.payments).where(eq(schema.payments.orderId, result.orderId));
  return { ...result, payment: payment!, variant };
}

function adminHeaders() {
  return {
    cookie: `${ADMIN_SESSION_COOKIE}=${admin.token}`,
    "x-csrf-token": admin.csrf,
  };
}

async function adminPost(url: string, payload: unknown) {
  return app.inject({ method: "POST", url, headers: adminHeaders(), payload });
}

async function postWebhook(body: unknown): Promise<{ statusCode: number; json: () => Record<string, unknown> }> {
  const raw = JSON.stringify(body);
  const signature = `sha256=${crypto.createHmac("sha256", SANDBOX_SECRET).update(raw).digest("hex")}`;
  const res = await app.inject({
    method: "POST",
    url: "/api/webhooks/sandbox",
    headers: { "content-type": "application/json", "x-signature": signature },
    payload: raw,
  });
  return { statusCode: res.statusCode, json: () => res.json() as Record<string, unknown> };
}

function approvedPayload(payment: { providerTransactionId: string | null; amountCents: number }, eventId: string) {
  return {
    id: eventId,
    type: "payment.approved",
    data: { transactionId: payment.providerTransactionId, amountCents: payment.amountCents, currency: "BRL" },
  };
}

async function orderById(id: string) {
  const [row] = await db.select().from(schema.orders).where(eq(schema.orders.id, id));
  return row!;
}

async function inventoryOf(variantId: string) {
  const [row] = await db.select().from(schema.inventory).where(eq(schema.inventory.variantId, variantId));
  return row!;
}

describe("ciclo completo do pedido sandbox", () => {
  it("checkout → webhook → separação → etiqueta → envio (baixa) → entrega, com histórico", async () => {
    const { orderId, payment, variant } = await checkout(2);

    // 1. Checkout: pedido aguardando pagamento e estoque RESERVADO (não baixado).
    expect((await orderById(orderId)).status).toBe("aguardando_pagamento");
    expect((await inventoryOf(variant.id)).reserved).toBe(2);

    // 2. Webhook assinado aprova o pagamento e move o pedido.
    const payload = approvedPayload(payment, `evt-${RUN}-1`);
    const first = await postWebhook(payload);
    expect(first.statusCode, JSON.stringify(first.json())).toBe(200);
    expect((await orderById(orderId)).status).toBe("pagamento_aprovado");
    expect((await inventoryOf(variant.id)).reserved).toBe(2);

    // 3. Mesma entrega de novo: NÃO duplica evento nem altera estado.
    const second = await postWebhook(payload);
    expect(second.statusCode, JSON.stringify(second.json())).toBe(200);
    const events = await db
      .select()
      .from(schema.paymentEvents)
      .where(and(eq(schema.paymentEvents.provider, "sandbox"), eq(schema.paymentEvents.eventId, `sandbox:evt-${RUN}-1`)));
    expect(events).toHaveLength(1);

    // 4. Separação com motivo registrado.
    const toPicking = await adminPost(`/api/admin/orders/${orderId}/transition`, {
      status: "separacao",
      reason: "Separação conferida: 1/1 itens",
    });
    expect(toPicking.statusCode, toPicking.body).toBe(200);

    const toPacked = await adminPost(`/api/admin/orders/${orderId}/transition`, { status: "preparando_envio" });
    expect(toPacked.statusCode, toPacked.body).toBe(200);

    // 5. Etiqueta/expedição: move para enviado e BAIXA o estoque físico.
    const shipped = await adminPost(`/api/admin/orders/${orderId}/shipment`, {
      carrier: "Correios",
      trackingCode: `CICLO${RUN.slice(-6)}BR`,
      estimatedDays: 5,
    });
    expect(shipped.statusCode, shipped.body).toBe(201);
    expect((await orderById(orderId)).status).toBe("enviado");
    const afterShip = await inventoryOf(variant.id);
    expect(afterShip.physical).toBe(8); // 10 − 2 vendidos
    expect(afterShip.reserved).toBe(0); // reserva consumida, não pendurada

    // 5.1 O alerta de "enviado" no outbox carrega transportadora e código —
    // sem isso o e-mail manda o cliente acompanhar um código que não recebeu.
    const shipAlerts = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "order.enviado"))
      .orderBy(desc(schema.notifications.createdAt))
      .limit(1);
    expect(shipAlerts[0]?.body).toContain(`CICLO${RUN.slice(-6)}BR`);
    expect(shipAlerts[0]?.body).toContain("Correios");

    // 6. Entrega: não baixa estoque uma segunda vez.
    const delivered = await adminPost(`/api/admin/orders/${orderId}/transition`, { status: "entregue" });
    expect(delivered.statusCode, delivered.body).toBe(200);
    const afterDelivery = await inventoryOf(variant.id);
    expect(afterDelivery.physical).toBe(8);
    expect(afterDelivery.reserved).toBe(0);

    // 7. Histórico auditável do começo ao fim.
    const history = await db
      .select()
      .from(schema.orderStatusHistory)
      .where(eq(schema.orderStatusHistory.orderId, orderId));
    const chain = history.map((h) => `${h.fromStatus ?? "∅"}→${h.toStatus}`);
    expect(chain).toEqual(
      expect.arrayContaining([
        "aguardando_pagamento→pagamento_aprovado",
        "pagamento_aprovado→separacao",
        "separacao→preparando_envio",
        "preparando_envio→enviado",
        "enviado→entregue",
      ]),
    );
    expect(history.some((h) => h.reason === "Separação conferida: 1/1 itens")).toBe(true);

    // 8. Movimento de saída registrado com referência ao pedido.
    const movements = await db
      .select()
      .from(schema.inventoryMovements)
      .where(eq(schema.inventoryMovements.orderId, orderId));
    expect(movements.some((m) => m.type === "saida" && m.quantity === 2)).toBe(true);

    // 9. Etiqueta e evento de rastreio presentes.
    const shipmentRows = await db.select().from(schema.shipments).where(eq(schema.shipments.orderId, orderId));
    expect(shipmentRows).toHaveLength(1);
    expect(shipmentRows[0]!.trackingCode).toBe(`CICLO${RUN.slice(-6)}BR`);
    const shipmentEvents = await db
      .select()
      .from(schema.shippingEvents)
      .where(eq(schema.shippingEvents.shipmentId, shipmentRows[0]!.id));
    expect(shipmentEvents.length).toBeGreaterThan(0);
  });

  it("cancelamento antes do envio devolve a reserva (não baixa o físico)", async () => {
    const { orderId, variant } = await checkout(1);
    expect((await inventoryOf(variant.id)).reserved).toBe(1);

    const cancelled = await adminPost(`/api/admin/orders/${orderId}/transition`, { status: "cancelado" });
    expect(cancelled.statusCode, cancelled.body).toBe(200);

    const inv = await inventoryOf(variant.id);
    expect(inv.physical).toBe(10);
    expect(inv.reserved).toBe(0);
  });

  it("envio sem itens no pedido não quebra a baixa (pedido vazio é válido)", async () => {
    const { orderId, payment, variant } = await checkout(1);
    const approved = await postWebhook(approvedPayload(payment, `evt-${RUN}-vazio`));
    expect(approved.statusCode, JSON.stringify(approved.json())).toBe(200);
    const toPicking = await adminPost(`/api/admin/orders/${orderId}/transition`, { status: "separacao" });
    expect(toPicking.statusCode, toPicking.body).toBe(200);
    // Simula pedido sem itens (ex.: item removido por estorno parcial): a baixa
    // não pode explodir por lista vazia.
    await db.delete(schema.orderItems).where(eq(schema.orderItems.orderId, orderId));
    await db.update(schema.inventory).set({ reserved: 0 }).where(eq(schema.inventory.variantId, variant.id));
    const toPacked = await adminPost(`/api/admin/orders/${orderId}/transition`, { status: "preparando_envio" });
    expect(toPacked.statusCode, toPacked.body).toBe(200);
    const shipped = await adminPost(`/api/admin/orders/${orderId}/shipment`, { carrier: "Jadlog" });
    expect(shipped.statusCode, shipped.body).toBe(201);
  });
});
