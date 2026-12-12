// language: TS, file: apps/api/src/services/reviews.test.ts, target: vitest + PGlite
// PDP-04: só quem comprou e recebeu avalia; nasce pendente e só "aprovado"
// entra na lista pública/agregado. Uma avaliação por cliente/produto.
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, schema } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { createReview, listApprovedReviews, getReviewAggregate, getReviewEligibility } from "./reviews.js";

let db: any;
const RUN = `${Date.now()}`;

async function clearTables() {
  await db.execute(`DELETE FROM "product_reviews"`).catch(() => {});
  await db.execute(`DELETE FROM "order_items"`).catch(() => {});
  await db.execute(`DELETE FROM "orders"`).catch(() => {});
  await db.execute(`DELETE FROM "product_images"`).catch(() => {});
  await db.execute(`DELETE FROM "product_specs"`).catch(() => {});
  await db.execute(`DELETE FROM "related_products"`).catch(() => {});
  await db.execute(`DELETE FROM "product_variants"`).catch(() => {});
  await db.execute(`DELETE FROM "products"`).catch(() => {});
  await db.execute(`DELETE FROM "customers"`).catch(() => {});
  await db.execute(`DELETE FROM "categories"`).catch(() => {});
}

async function seedBuyer() {
  const [cat] = await db
    .insert(schema.categories)
    .values({ name: `Cat Review ${RUN}`, slug: `cat-review-${RUN}-${crypto.randomUUID().slice(0, 6)}`, ageRestricted: false, active: true })
    .returning();
  const [prod] = await db
    .insert(schema.products)
    .values({ name: "Produto Avaliável", slug: `prod-review-${RUN}-${crypto.randomUUID().slice(0, 6)}`, categoryId: cat.id, published: true, condicao: "novo" })
    .returning();
  const [variant] = await db
    .insert(schema.productVariants)
    .values({ productId: prod.id, sku: `REV-${RUN}-${crypto.randomUUID().slice(0, 6)}`, name: "Unico", priceCents: 10000, active: true })
    .returning();
  const [buyer] = await db
    .insert(schema.customers)
    .values({ name: "Maria Silva", email: `buyer-${RUN}-${crypto.randomUUID().slice(0, 6)}@t.local` })
    .returning();
  const [order] = await db
    .insert(schema.orders)
    .values({
      number: `AA-${RUN.slice(-6)}-${String(Math.floor(100000 + Math.random() * 900000))}`,
      customerId: buyer.id,
      status: "entregue",
      subtotalCents: 10000,
      totalCents: 10000,
      addressJson: {},
    })
    .returning();
  await db.insert(schema.orderItems).values({
    id: crypto.randomUUID(),
    orderId: order.id,
    variantId: variant.id,
    sku: variant.sku,
    name: "Produto Avaliável",
    quantity: 1,
    unitPriceCents: 10000,
    totalCents: 10000,
  });
  const [stranger] = await db
    .insert(schema.customers)
    .values({ name: "Nunca Comprou", email: `stranger-${RUN}-${crypto.randomUUID().slice(0, 6)}@t.local` })
    .returning();
  return { prod, variant, buyer, stranger };
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

describe("avaliações de compradores (PDP-04)", () => {
  beforeEach(async () => {
    await clearTables();
  });

  it("quem nunca comprou é recusado", async () => {
    const { prod, stranger } = await seedBuyer();
    await expect(
      createReview(db, { productId: prod.id, customerId: stranger.id, rating: 5, body: "Ótimo produto" }),
    ).rejects.toThrow(/compr/);
  });

  it("comprador cria pendente: fora da lista pública até moderar; duplicada leva 409", async () => {
    const { prod, buyer } = await seedBuyer();
    const created = await createReview(db, {
      productId: prod.id,
      customerId: buyer.id,
      rating: 4,
      title: "Bom",
      body: "Produto conforme o anunciado.",
    });
    expect(created.status).toBe("pendente");
    expect(await listApprovedReviews(db, prod.id)).toEqual([]);
    expect(await getReviewAggregate(db, prod.id)).toEqual({ count: 0, average: 0 });

    await expect(
      createReview(db, { productId: prod.id, customerId: buyer.id, rating: 5, body: "Segunda avaliação" }),
    ).rejects.toMatchObject({ code: "already_reviewed" });
  });

  it("elegibilidade é por produto: comprou só X → Y recusado; comprou Y também → os dois liberam", async () => {
    const { prod: prodX, buyer } = await seedBuyer();
    const [cat] = await db.select().from(schema.categories).limit(1);
    const [prodY] = await db
      .insert(schema.products)
      .values({ name: "Produto Y", slug: `prod-y-${RUN}-${crypto.randomUUID().slice(0, 6)}`, categoryId: cat.id, published: true, condicao: "novo" })
      .returning();
    const [variantY] = await db
      .insert(schema.productVariants)
      .values({ productId: prodY.id, sku: `REVY-${RUN}-${crypto.randomUUID().slice(0, 6)}`, name: "Unico", priceCents: 12000, active: true })
      .returning();

    // Comprou só X: X liberado, Y recusado.
    expect(await getReviewEligibility(db, { customerId: buyer.id, productId: prodX.id })).toMatchObject({ eligible: true, alreadyReviewed: false });
    expect(await getReviewEligibility(db, { customerId: buyer.id, productId: prodY.id })).toMatchObject({ eligible: false, alreadyReviewed: false });
    await expect(
      createReview(db, { productId: prodY.id, customerId: buyer.id, rating: 5, body: "Não comprei este" }),
    ).rejects.toThrow(/compr/);
    const revX = await createReview(db, { productId: prodX.id, customerId: buyer.id, rating: 5, body: "X entregue, ótimo." });
    expect(revX.status).toBe("pendente");
    expect(await getReviewEligibility(db, { customerId: buyer.id, productId: prodX.id })).toMatchObject({ alreadyReviewed: true });

    // Comprou Y também (pedido entregue separado): Y libera; X segue uma só.
    const [order2] = await db
      .insert(schema.orders)
      .values({
        number: `AA-${RUN.slice(-6)}-${String(Math.floor(100000 + Math.random() * 900000))}`,
        customerId: buyer.id,
        status: "entregue",
        subtotalCents: 12000,
        totalCents: 12000,
        addressJson: {},
      })
      .returning();
    await db.insert(schema.orderItems).values({
      id: crypto.randomUUID(),
      orderId: order2.id,
      variantId: variantY.id,
      sku: variantY.sku,
      name: "Produto Y",
      quantity: 1,
      unitPriceCents: 12000,
      totalCents: 12000,
    });
    expect(await getReviewEligibility(db, { customerId: buyer.id, productId: prodY.id })).toMatchObject({ eligible: true, alreadyReviewed: false });
    const revY = await createReview(db, { productId: prodY.id, customerId: buyer.id, rating: 4, body: "Y também entregue." });
    expect(revY.status).toBe("pendente");
  });

  it("após aprovação, entra na lista (só primeiro nome) e no agregado", async () => {
    const { prod, buyer } = await seedBuyer();
    const created = await createReview(db, {
      productId: prod.id,
      customerId: buyer.id,
      rating: 5,
      body: "Recomendo.",
    });
    await db.update(schema.productReviews).set({ status: "aprovado" }).where(eq(schema.productReviews.id, created.id));

    const list = await listApprovedReviews(db, prod.id);
    expect(list).toHaveLength(1);
    expect(list[0]!.customerName).toBe("Maria");
    expect(list[0]!.rating).toBe(5);
    expect(await getReviewAggregate(db, prod.id)).toEqual({ count: 1, average: 5 });
  });
});
