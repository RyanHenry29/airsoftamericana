// language: TS, target: vitest
// Painel "Início": cada número tem que sair do banco, incluindo a separação
// entre estoque baixo (tem unidade no limite) e esgotado (zero vendável).
import { describe, it, expect, beforeAll } from "vitest";
import fastify from "fastify";
import cookie from "@fastify/cookie";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import { hashPassword } from "../lib/crypto.js";
import { createSession } from "../services/sessions.js";
import { authMiddleware } from "../middleware/auth.js";
import { registerAdminRoutes } from "./admin.js";

let db: any;
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function makeAuthed(role: string) {
  const email = `dash-${role}-${RUN}-${Math.random().toString(36).slice(2)}@t.local`;
  const [u] = await db
    .insert(schema.users)
    .values({ email, passwordHash: await hashPassword("Senha123!"), name: role, role, active: true, mfaEnabled: true })
    .returning();
  const s = await createSession(db, { userId: u.id, mfaVerified: true });
  return { userId: u.id, token: s.token };
}

async function buildApp() {
  const app = fastify({ bodyLimit: 4 * 1024 * 1024 });
  await app.register(cookie);
  app.decorate("db", db);
  app.addHook("preHandler", async (req) => {
    if (req.url.startsWith("/api/admin")) await authMiddleware(req as any);
  });
  registerAdminRoutes(app, db);
  await app.ready();
  return app;
}

async function categoryId(): Promise<string> {
  const [existing] = await db.select({ id: schema.categories.id }).from(schema.categories).limit(1);
  if (existing?.id) return existing.id;
  const [created] = await db
    .insert(schema.categories)
    .values({ name: `[DEMO] dash ${RUN}`, slug: `dash-${RUN}`, description: "", ageRestricted: false, active: true, position: 0 } as any)
    .returning();
  return created!.id;
}

async function seedProduct(opts: {
  physical: number;
  min?: number;
  weightGrams?: number;
  description?: string;
  withImage?: boolean;
}) {
  const cat = await categoryId();
  const suffix = Math.random().toString(36).slice(2, 7);
  const [product] = await db
    .insert(schema.products)
    .values({
      name: `[DEMO] dash ${suffix}`,
      slug: `dash-${RUN}-${suffix}`,
      shortDescription: "",
      description: opts.description ?? "descrição completa",
      categoryId: cat,
      ageRestricted: false,
      featured: false,
      published: true,
      condicao: "novo",
    } as any)
    .returning();
  const [variant] = await db
    .insert(schema.productVariants)
    .values({
      productId: product!.id,
      sku: `DASH-${RUN}-${suffix}`,
      name: "Padrão",
      priceCents: 10000,
      promoPriceCents: null,
      active: true,
      weightGrams: opts.weightGrams ?? 500,
    } as any)
    .returning();
  await db
    .insert(schema.inventory)
    .values({ variantId: variant!.id, physical: opts.physical, reserved: 0, minQuantity: opts.min ?? 0 } as any);
  if (opts.withImage) {
    await db
      .insert(schema.productImages)
      .values({ productId: product!.id, url: "https://example.invalid/dash.webp", alt: "dash", kind: "image", position: 0 } as any);
  }
  return { product: product!, variant: variant! };
}

async function seedCustomer() {
  const [customer] = await db
    .insert(schema.customers)
    .values({ name: "Cliente Dash", email: `dash-cli-${RUN}-${Math.random().toString(36).slice(2, 7)}@t.local` } as any)
    .returning();
  return customer!;
}

async function seedOrder(opts: { customerId: string; status: string; totalCents: number; createdAt?: Date }) {
  const [order] = await db
    .insert(schema.orders)
    .values({
      number: `DASH-${RUN.slice(-6)}${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
      customerId: opts.customerId,
      status: opts.status,
      subtotalCents: opts.totalCents,
      totalCents: opts.totalCents,
      paymentMethod: "pix",
      addressJson: { recipient: "Cliente", zip: "13000000" },
      ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
    } as any)
    .returning();
  return order!;
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

describe("painel Início", () => {
  it("filas, funil, vendas, estoque e chargeback saem do banco (sem número inventado)", async () => {
    const app = await buildApp();
    const sa = await makeAuthed("superadmin");
    const before = (await app.inject({ method: "GET", url: "/api/admin/dashboard", cookies: { aa_session: sa.token } })).json();

    const customer = await seedCustomer();
    const paid = await seedOrder({ customerId: customer.id, status: "pagamento_aprovado", totalCents: 12345 });
    await seedOrder({ customerId: customer.id, status: "aguardando_pagamento", totalCents: 5000 });
    await seedOrder({ customerId: customer.id, status: "separacao", totalCents: 7000 });
    await seedOrder({ customerId: customer.id, status: "preparando_envio", totalCents: 8000 });
    const shipped = await seedOrder({
      customerId: customer.id,
      status: "enviado",
      totalCents: 4000,
      createdAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000),
    });

    await db.insert(schema.orderItems).values({
      orderId: paid.id,
      variantId: paid.id,
      sku: `TOPDASH-${RUN}`,
      name: `Produto topo ${RUN}`,
      quantity: 999,
      unitPriceCents: 3000,
      totalCents: 2997000,
    } as any);

    const [shipment] = await db
      .insert(schema.shipments)
      .values({
        orderId: shipped.id,
        carrier: "Correios",
        trackingCode: `DASH${RUN.slice(-6)}BR`,
        shippedAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
        estimatedDays: 3,
      } as any)
      .returning();
    await db.insert(schema.shippingEvents).values({
      shipmentId: shipment!.id,
      status: "exception",
      description: "Objeto aguardando retirada",
    } as any);

    const out = await seedProduct({ physical: 0, withImage: true });
    const low = await seedProduct({ physical: 1, min: 5, withImage: true });
    await seedProduct({ physical: 10, weightGrams: 0, description: "" });

    const [payment] = await db
      .insert(schema.payments)
      .values({
        orderId: paid.id,
        provider: "sandbox",
        method: "pix",
        status: "aprovado",
        amountCents: 12345,
        providerTransactionId: `DASH-PAY-${RUN}`,
      } as any)
      .returning();
    await db.insert(schema.chargebacks).values({
      orderId: paid.id,
      paymentId: payment!.id,
      provider: "sandbox",
      gateway: "sandbox",
      providerDisputeId: `DASH-CB-${RUN}`,
      status: "notificado",
      amountCents: 12345,
      notifiedAt: new Date(),
      respondBy: new Date(Date.now() + 24 * 60 * 60 * 1000),
    } as any);

    const res = await app.inject({ method: "GET", url: "/api/admin/dashboard", cookies: { aa_session: sa.token } });
    expect(res.statusCode, res.body).toBe(200);
    const after = res.json();

    expect(after.action.pendingPayment).toBe(before.action.pendingPayment + 1);
    expect(after.action.awaitingSeparation).toBe(before.action.awaitingSeparation + 1);
    expect(after.action.separating).toBe(before.action.separating + 1);
    expect(after.action.awaitingShipment).toBe(before.action.awaitingShipment + 1);
    expect(after.action.deliveryOverdue).toBe(before.action.deliveryOverdue + 1);
    expect(after.action.deliveryProblems).toBe(before.action.deliveryProblems + 1);
    expect(after.action.chargebacksDueSoon).toBe(before.action.chargebacksDueSoon + 1);

    // Reenvio (segunda etiqueta) e segundo evento de exceção no MESMO pedido
    // não podem inflar os cartões: o painel conta pedidos, não etiquetas/eventos.
    await db.insert(schema.shipments).values({
      orderId: shipped.id,
      carrier: "Correios",
      shippedAt: new Date(Date.now() - 9 * 24 * 60 * 60 * 1000),
      estimatedDays: 2,
    } as any);
    await db.insert(schema.shippingEvents).values({
      shipmentId: shipment!.id,
      status: "failed",
      description: "Segunda tentativa de entrega",
    } as any);
    const again = (
      await app.inject({ method: "GET", url: "/api/admin/dashboard", cookies: { aa_session: sa.token } })
    ).json();
    expect(again.action.deliveryOverdue).toBe(after.action.deliveryOverdue);
    expect(again.action.deliveryProblems).toBe(after.action.deliveryProblems);

    const pago = after.funnel.find((s: any) => s.key === "pagamento_aprovado");
    expect(pago.count).toBe(before.funnel.find((s: any) => s.key === "pagamento_aprovado").count + 1);
    expect(after.funnel.find((s: any) => s.key === "enviado").count).toBe(
      before.funnel.find((s: any) => s.key === "enviado").count + 1,
    );

    // Pago + separação + preparando envio são pedidos com dinheiro capturado;
    // aguardando_pagamento não entra em venda.
    expect(after.sales.todayCents).toBe(before.sales.todayCents + 12345 + 7000 + 8000);
    expect(after.sales.todayOrders).toBe(before.sales.todayOrders + 3);
    expect(after.sales.weekCents).toBe(before.sales.weekCents + 12345 + 7000 + 8000);
    expect(after.sales.monthCents).toBe(before.sales.monthCents + 12345 + 7000 + 8000);
    expect(after.sales.series).toHaveLength(30);
    const lastDay = after.sales.series[after.sales.series.length - 1];
    expect(lastDay.cents).toBeGreaterThanOrEqual(12345 + 7000 + 8000);

    const top = after.topProducts.find((p: any) => p.name === `Produto topo ${RUN}`);
    expect(top).toMatchObject({ qty: 999, revenueCents: 2997000 });

    const numbers = after.latestOrders.map((o: any) => o.number);
    expect(numbers).toContain(paid.number);
    expect(after.latestOrders.length).toBeLessThanOrEqual(6);

    expect(after.stock.lowStockVariants).toBe(before.stock.lowStockVariants + 1);
    expect(after.stock.outOfStockVariants).toBe(before.stock.outOfStockVariants + 1);
    expect(after.stock.outOfStockProducts).toBe(before.stock.outOfStockProducts + 1);
    expect(after.stock.noImage).toBe(before.stock.noImage + 1);
    expect(after.stock.noDescription).toBe(before.stock.noDescription + 1);
    expect(after.stock.noWeight).toBe(before.stock.noWeight + 1);
    expect(after.stock.worst.length).toBeLessThanOrEqual(5);
    for (const item of after.stock.worst) {
      expect(item.available).toBeGreaterThan(0);
      expect(item.available).toBeLessThanOrEqual(item.minQuantity);
    }

    // Os filtros da lista (baixo ≠ esgotado) são cobertos em
    // inventory-admin.test.ts, onde as rotas de /api/admin/inventory existem.
    expect(out.variant.id).toBeTruthy();
    expect(low.variant.id).toBeTruthy();

    await app.close();
  });

  it("sem sessão não lê o painel (401)", async () => {
    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/admin/dashboard" });
    expect(res.statusCode).toBe(401);
    await app.close();
  });
});
