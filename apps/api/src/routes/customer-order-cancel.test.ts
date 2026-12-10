// language: TS, file: apps/api/src/routes/customer-order-cancel.test.ts, target: vitest
// Cliente cancela o próprio pedido ainda aguardando pagamento: só o dono,
// só nesse status, sem pagamento aprovado — estoque volta pela máquina
// central de pedidos. Sessão via Bearer, app.inject real.
import { describe, it, expect, beforeAll } from "vitest";
import fastify from "fastify";
import fastifyCookie from "@fastify/cookie";
import { eq, desc } from "drizzle-orm";
import { routes } from "./index.js";
import { config } from "../config.js";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import { signJwt } from "../middleware/auth.js";

let db: any;
let app: any;
const RUN = Date.now();
let seq = 0;
let ownerToken = "";
let intruderToken = "";
let ownerId = "";

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

async function seedCustomer(name: string): Promise<string> {
  const [c] = await db
    .insert(schema.customers)
    .values({ name, email: `cancel-${RUN}-${seq}@t.local`, passwordHash: "hash", cpf: "12345678901", bornAt: new Date("1990-01-01T00:00:00.000Z"), ageVerifiedAt: new Date() })
    .returning();
  seq += 1;
  return c!.id;
}

async function seedVariant(reserved: number) {
  const s = `${RUN}-${seq++}`;
  const [cat] = await db.insert(schema.categories).values({ name: "CancelTest", slug: `cancel-${s}`, active: true }).returning();
  const [brand] = await db.insert(schema.brands).values({ name: "CancelTest", slug: `cancel-marca-${s}` }).returning();
  const [product] = await db
    .insert(schema.products)
    .values({ name: "Produto Cancel", slug: `produto-cancel-${s}`, categoryId: cat!.id, brandId: brand!.id, published: true })
    .returning();
  const [variant] = await db
    .insert(schema.productVariants)
    .values({ productId: product!.id, sku: `CANCEL-${s}`, name: "Padrão", priceCents: 10000, active: true })
    .returning();
  await db.insert(schema.inventory).values({ variantId: variant!.id, physical: 10, reserved, minQuantity: 0 });
  return variant!;
}

async function seedOrder(opts: {
  customerId: string;
  variantId: string;
  status?: string;
  payStatus?: string;
  qty?: number;
}) {
  const qty = opts.qty ?? 2;
  const s = `${RUN}-${seq++}`;
  const [order] = await db
    .insert(schema.orders)
    .values({
      number: `CXL${s}`,
      customerId: opts.customerId,
      status: opts.status ?? "aguardando_pagamento",
      subtotalCents: 10000 * qty,
      discountCents: 0,
      shippingCents: 0,
      totalCents: 10000 * qty,
      paymentMethod: "pix",
      addressJson: { zip: "13000000" },
    })
    .returning();
  await db.insert(schema.orderItems).values({
    orderId: order!.id,
    variantId: opts.variantId,
    sku: `CANCEL-${s}`,
    name: "Produto Cancel",
    quantity: qty,
    unitPriceCents: 10000,
    totalCents: 10000 * qty,
  });
  await db.insert(schema.payments).values({
    orderId: order!.id,
    provider: "sandbox",
    method: "pix",
    amountCents: 10000 * qty,
    status: opts.payStatus ?? "pendente",
    providerTransactionId: `tx-cancel-${s}`,
  });
  return order!;
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
  ownerId = await seedCustomer("Dono Cancel");
  const intruderId = await seedCustomer("Intruso Cancel");
  ownerToken = await signJwt({ sub: ownerId, role: "customer", type: "customer" });
  intruderToken = await signJwt({ sub: intruderId, role: "customer", type: "customer" });
  const instance = fastify();
  await instance.register(fastifyCookie);
  await routes(instance, config as any, db);
  await instance.ready();
  app = instance;
});

describe("POST /api/customer/orders/:id/cancel", () => {
  it("sem sessão → 401", async () => {
    const res = await app.inject({ method: "POST", url: `/api/customer/orders/${crypto.randomUUID()}/cancel` });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("unauthorized");
  });

  it("id não-uuid → 404", async () => {
    const res = await app.inject({ method: "POST", url: "/api/customer/orders/nao-e-uuid/cancel", headers: auth(ownerToken) });
    expect(res.statusCode).toBe(404);
  });

  it("pedido de outro cliente → 404 (anti-enumeração)", async () => {
    const variant = await seedVariant(2);
    const order = await seedOrder({ customerId: ownerId, variantId: variant.id });
    const res = await app.inject({ method: "POST", url: `/api/customer/orders/${order.id}/cancel`, headers: auth(intruderToken) });
    expect(res.statusCode).toBe(404);
    const [row] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(row.status).toBe("aguardando_pagamento");
  });

  it("dono + aguardando pagamento → cancela, libera estoque e registra histórico", async () => {
    const variant = await seedVariant(2);
    const order = await seedOrder({ customerId: ownerId, variantId: variant.id, qty: 2 });
    const res = await app.inject({ method: "POST", url: `/api/customer/orders/${order.id}/cancel`, headers: auth(ownerToken) });
    expect(res.statusCode).toBe(200);
    expect(res.json().order.status).toBe("cancelado");
    expect(res.json().moved).toBe(true);

    const [inv] = await db.select().from(schema.inventory).where(eq(schema.inventory.variantId, variant.id));
    expect(inv.reserved).toBe(0);
    expect(inv.physical).toBe(10);

    const hist = await db
      .select()
      .from(schema.orderStatusHistory)
      .where(eq(schema.orderStatusHistory.orderId, order.id))
      .orderBy(desc(schema.orderStatusHistory.createdAt))
      .limit(1);
    expect(hist[0]?.toStatus).toBe("cancelado");
  });

  it("já cancelado → 409 na segunda tentativa", async () => {
    const variant = await seedVariant(1);
    const order = await seedOrder({ customerId: ownerId, variantId: variant.id, qty: 1 });
    const first = await app.inject({ method: "POST", url: `/api/customer/orders/${order.id}/cancel`, headers: auth(ownerToken) });
    expect(first.statusCode).toBe(200);
    const second = await app.inject({ method: "POST", url: `/api/customer/orders/${order.id}/cancel`, headers: auth(ownerToken) });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe("order_not_cancellable");
  });

  it("pedido já pago (pagamento_aprovado) → 409 e status intacto", async () => {
    const variant = await seedVariant(2);
    const order = await seedOrder({ customerId: ownerId, variantId: variant.id, status: "pagamento_aprovado", payStatus: "aprovado" });
    const res = await app.inject({ method: "POST", url: `/api/customer/orders/${order.id}/cancel`, headers: auth(ownerToken) });
    expect(res.statusCode).toBe(409);
    const [row] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(row.status).toBe("pagamento_aprovado");
  });

  it("aguardando pagamento MAS com pagamento aprovado registrado → 409 (corrida com webhook)", async () => {
    const variant = await seedVariant(2);
    const order = await seedOrder({ customerId: ownerId, variantId: variant.id, payStatus: "aprovado" });
    const res = await app.inject({ method: "POST", url: `/api/customer/orders/${order.id}/cancel`, headers: auth(ownerToken) });
    expect(res.statusCode).toBe(409);
    const [row] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(row.status).toBe("aguardando_pagamento");
  });
});
