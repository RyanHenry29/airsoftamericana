// language: TS, file: apps/api/src/routes/reports-overview.test.ts, target: vitest + PGlite
// Relatório operacional: período explícito, dia comercial de São Paulo, margem
// só para quem pode ver custo, e nunca um número inventado (período vazio = 0).
import { describe, it, expect, beforeAll } from "vitest";
import fastify from "fastify";
import cookie from "@fastify/cookie";
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import { hashPassword } from "../lib/crypto.js";
import { createSession } from "../services/sessions.js";
import { csrfGuard } from "../lib/csrf.js";
import { authMiddleware } from "../middleware/auth.js";
import { registerAdminRoutes } from "./admin.js";

let db: any;
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
// Período exótico: nenhum outro teste grava pedidos em 2000, então os números
// deste teste não dependem do banco acumulado.
const DAY = "2000-01-01";
const IN_PERIOD = new Date("2000-01-01T15:00:00Z");
const OUT_PERIOD = new Date("2000-02-01T15:00:00Z");

async function makeAuthed(role: string) {
  const email = `rep-${role}-${RUN}-${Math.random().toString(36).slice(2)}@t.local`;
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
  app.addHook("preHandler", csrfGuard);
  registerAdminRoutes(app, db);
  await app.ready();
  return app;
}

async function seedCustomer() {
  const [customer] = await db
    .insert(schema.customers)
    .values({ name: "Cliente Relatório", email: `rel-${RUN}-${Math.random().toString(36).slice(2)}@t.local` } as any)
    .returning();
  return customer!;
}

async function seedOrder(opts: { customerId: string; totalCents: number; createdAt: Date; status?: string }) {
  const [order] = await db
    .insert(schema.orders)
    .values({
      number: `REP-${RUN.slice(-6)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      customerId: opts.customerId,
      status: opts.status ?? "pagamento_aprovado",
      subtotalCents: opts.totalCents,
      discountCents: 500,
      shippingCents: 1000,
      totalCents: opts.totalCents,
      paymentMethod: "pix",
      addressJson: { recipient: "Cliente", zip: "13000000" },
      createdAt: opts.createdAt,
    } as any)
    .returning();
  return order!;
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

describe("relatório operacional (overview)", () => {
  it("sem sessão: 401", async () => {
    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/admin/reports/overview" });
    expect(res.statusCode, res.body).toBe(401);
    await app.close();
  });

  it("período invertido: 400 com mensagem", async () => {
    const app = await buildApp();
    const sa = await makeAuthed("superadmin");
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/reports/overview?from=2000-01-02&to=2000-01-01",
      cookies: { aa_session: sa.token },
    });
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json().error.code).toBe("invalid_input");
    await app.close();
  });

  it("período explícito soma só o que está dentro; margem respeita quem pode ver custo", async () => {
    const app = await buildApp();
    const sa = await makeAuthed("superadmin");
    const url = `/api/admin/reports/overview?from=${DAY}&to=${DAY}`;
    const get = async (token: string) => {
      const res = await app.inject({ method: "GET", url, cookies: { aa_session: token } });
      expect(res.statusCode, res.body).toBe(200);
      return res.json();
    };
    // O banco de teste é persistente entre execuções: mede-se o delta.
    const before = await get(sa.token);
    const customer = await seedCustomer();

    // Dentro do período: 1 pedido pago de R$ 100,00 (com R$ 5,00 de desconto e R$ 10,00 de frete).
    const inside = await seedOrder({ customerId: customer.id, totalCents: 10000, createdAt: IN_PERIOD });
    // Fora do período: não pode contaminar.
    await seedOrder({ customerId: customer.id, totalCents: 99999, createdAt: OUT_PERIOD });
    // Cancelado dentro do período: não é venda.
    await seedOrder({ customerId: customer.id, totalCents: 12345, createdAt: IN_PERIOD, status: "cancelado" });

    const [variant] = await db
      .insert(schema.productVariants)
      .values({
        productId: (await db.insert(schema.products).values({ name: "Produto Relatório", slug: `rel-${RUN}`, categoryId: (await db.insert(schema.categories).values({ name: "Rel", slug: `rel-cat-${RUN}`, active: true }).returning())[0].id, published: true, costCents: 3000 }).returning())[0].id,
        sku: `REL-${RUN}`,
        name: "Padrão",
        priceCents: 5000,
        active: true,
      })
      .returning();
    await db.insert(schema.orderItems).values({
      orderId: inside.id,
      variantId: variant!.id,
      sku: `REL-${RUN}`,
      name: "Produto Relatório",
      quantity: 2,
      unitPriceCents: 5000,
      totalCents: 10000,
    } as any);
    // Linha sem variante existente: conta como "sem custo", não como custo zero.
    await db.insert(schema.orderItems).values({
      orderId: inside.id,
      variantId: inside.id,
      sku: `REL-SEM-CUSTO-${RUN}`,
      name: "Item sem custo",
      quantity: 1,
      unitPriceCents: 0,
      totalCents: 0,
    } as any);
    // Reembolso dentro do período entra no líquido.
    const [payment] = await db
      .insert(schema.payments)
      .values({ orderId: inside.id, provider: "sandbox", method: "pix", status: "aprovado", amountCents: 10000 } as any)
      .returning();
    await db.insert(schema.refunds).values({ paymentId: payment!.id, amountCents: 2000, createdAt: IN_PERIOD } as any);

    const after = await get(sa.token);

    expect(after.period).toEqual({ from: DAY, to: DAY });
    expect(after.sales.grossCents - before.sales.grossCents).toBe(10000);
    expect(after.sales.discountCents - before.sales.discountCents).toBe(500);
    expect(after.sales.shippingCents - before.sales.shippingCents).toBe(1000);
    expect(after.sales.refundCents - before.sales.refundCents).toBe(2000);
    expect(after.sales.netCents - before.sales.netCents).toBe(8000);
    expect(after.sales.orderCount - before.sales.orderCount).toBe(1);
    expect(after.sales.daily).toHaveLength(1);
    expect(after.sales.daily[0].orders - before.sales.daily[0].orders).toBe(1);
    expect(after.sales.daily[0].cents - before.sales.daily[0].cents).toBe(10000);
    const pixAfter = after.sales.byPaymentMethod.find((m: any) => m.method === "pix");
    const pixBefore = before.sales.byPaymentMethod.find((m: any) => m.method === "pix") ?? { orders: 0, cents: 0 };
    expect(pixAfter.orders - pixBefore.orders).toBe(1);
    expect(pixAfter.cents - pixBefore.cents).toBe(10000);

    // Margem (superadmin vê custo): receita coberta +10000, custo +6000 (2 × 3000).
    expect(after.margin).not.toBeNull();
    expect(after.margin.coveredRevenueCents - before.margin.coveredRevenueCents).toBe(10000);
    expect(after.margin.costCents - before.margin.costCents).toBe(6000);
    expect(after.margin.marginCents).toBe(after.margin.coveredRevenueCents - after.margin.costCents);
    if (after.margin.coveredRevenueCents > 0) {
      expect(after.margin.marginPercent).toBe(
        Math.round(((after.margin.coveredRevenueCents - after.margin.costCents) / after.margin.coveredRevenueCents) * 1000) / 10,
      );
    }
    expect(after.margin.itemsWithoutCost - before.margin.itemsWithoutCost).toBe(1);

    // Marketing lê relatório mas NÃO vê custo/margem.
    const mk = await makeAuthed("marketing");
    const mkBody = await get(mk.token);
    expect(mkBody.margin).toBeNull();
    expect(JSON.stringify(mkBody)).not.toContain("costCents");
    await app.close();
  });

  it("período vazio devolve zeros (nunca número inventado) e as chaves de operação", async () => {
    const app = await buildApp();
    const sa = await makeAuthed("superadmin");
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/reports/overview?from=1999-01-01&to=1999-01-02",
      cookies: { aa_session: sa.token },
    });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.sales.grossCents).toBe(0);
    expect(body.sales.orderCount).toBe(0);
    expect(body.sales.averageTicketCents).toBe(0);
    expect(body.sales.daily).toHaveLength(2);
    expect(body.topProducts).toEqual([]);
    expect(typeof body.stock.outOfStockVariants).toBe("number");
    expect(typeof body.stock.lowStockVariants).toBe("number");
    expect(typeof body.stock.deadStockCount).toBe("number");
    expect(Array.isArray(body.stock.deadStock)).toBe(true);
    expect(typeof body.content.noImage).toBe("number");
    expect(Array.isArray(body.content.sample)).toBe(true);
    expect(typeof body.abandonedCarts.count).toBe("number");
    expect(typeof body.abandonedCarts.valueCents).toBe("number");
    expect(Array.isArray(body.abandonedCarts.recent)).toBe(true);
    await app.close();
  });

  it("carrinho parado há 2h com itens entra no bloco de abandonados (delta exato)", async () => {
    const app = await buildApp();
    const sa = await makeAuthed("superadmin");
    const url = `/api/admin/reports/overview?from=${DAY}&to=${DAY}`;
    const get = async () => {
      const res = await app.inject({ method: "GET", url, cookies: { aa_session: sa.token } });
      expect(res.statusCode, res.body).toBe(200);
      return res.json();
    };
    const before = await get();

    const suffix = Math.random().toString(36).slice(2, 8);
    const [cat] = await db
      .insert(schema.categories)
      .values({ name: `Cat Relatório ${suffix}`, slug: `cat-rel-${RUN}-${suffix}`, ageRestricted: false, active: true })
      .returning();
    const [prod] = await db
      .insert(schema.products)
      .values({ name: "Produto Relatório", slug: `prod-rel-${RUN}-${suffix}`, categoryId: cat.id, published: true, condicao: "novo" } as any)
      .returning();
    const [variant] = await db
      .insert(schema.productVariants)
      .values({ productId: prod.id, sku: `REL-${RUN}-${suffix}`, name: "Unico", priceCents: 5000, active: true })
      .returning();
    const email = `abandono-${RUN}-${suffix}@t.local`;
    const [customer] = await db.insert(schema.customers).values({ name: "Cliente Abandono", email } as any).returning();
    const [cart] = await db
      .insert(schema.carts)
      .values({ customerId: customer.id, updatedAt: new Date(Date.now() - 2 * 3600_000) } as any)
      .returning();
    await db.insert(schema.cartItems).values({ cartId: cart.id, variantId: variant.id, quantity: 2 });

    const after = await get();
    expect(after.abandonedCarts.count - before.abandonedCarts.count).toBe(1);
    expect(after.abandonedCarts.valueCents - before.abandonedCarts.valueCents).toBe(10000);
    const mine = after.abandonedCarts.recent.find((c: any) => c.customerEmail === email);
    expect(mine).toBeTruthy();
    expect(mine.totalCents).toBe(10000);
    expect(mine.itemsCount).toBe(2);
    expect(mine.reminder1hAt).toBeNull();
    // Não vazar cart_items para os cleanups das outras suítes (FK RESTRICT em variants).
    await db.execute(`DELETE FROM "cart_items" WHERE "cart_id" = '${cart.id}'`);
    await db.execute(`DELETE FROM "carts" WHERE "id" = '${cart.id}'`);
    await app.close();
  });
});
