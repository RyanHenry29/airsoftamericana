// language: TS, file: apps/api/src/services/reviews.ts, target: Fastify 5 + drizzle
// Avaliações de compradores (PDP-04): só quem comprou E recebeu o item avalia;
// nasce pendente e só "aprovado" (moderação no admin) aparece na loja.
import { and, desc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";
import { badRequest, conflict, forbidden } from "../lib/errors.js";
import { decodeHtmlEntities } from "@airsoft/shared";

export interface PublicReview {
  id: string;
  rating: number;
  title: string | null;
  body: string;
  customerName: string;
  createdAt: Date;
}

function firstName(full: string): string {
  return decodeHtmlEntities(full).trim().split(/\s+/)[0] ?? "Cliente";
}

export async function listApprovedReviews(db: Db, productId: string): Promise<PublicReview[]> {
  const rows = await db
    .select({
      id: schema.productReviews.id,
      rating: schema.productReviews.rating,
      title: schema.productReviews.title,
      body: schema.productReviews.body,
      createdAt: schema.productReviews.createdAt,
      customerName: schema.customers.name,
    })
    .from(schema.productReviews)
    .innerJoin(schema.customers, eq(schema.customers.id, schema.productReviews.customerId))
    .where(and(eq(schema.productReviews.productId, productId), eq(schema.productReviews.status, "aprovado")))
    .orderBy(desc(schema.productReviews.createdAt))
    .limit(20);
  return rows.map((r) => ({
    id: r.id,
    rating: r.rating,
    title: r.title ? decodeHtmlEntities(r.title) : null,
    body: decodeHtmlEntities(r.body),
    customerName: firstName(r.customerName),
    createdAt: r.createdAt,
  }));
}

export async function getReviewAggregate(db: Db, productId: string): Promise<{ count: number; average: number }> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      average: sql<number>`coalesce(avg(${schema.productReviews.rating}), 0)`,
    })
    .from(schema.productReviews)
    .where(and(eq(schema.productReviews.productId, productId), eq(schema.productReviews.status, "aprovado")));
  const count = Number(row?.count ?? 0);
  return { count, average: count > 0 ? Math.round(Number(row?.average ?? 0) * 10) / 10 : 0 };
}

/**
 * Elegibilidade por produto: só quem tem pedido ENTREGUE contendo ESTE
 * produto pode avaliar ESTE produto. Comprou X → só X; comprou X e Y
 * (no mesmo pedido ou em pedidos diferentes) → os dois liberam.
 */
export async function getReviewEligibility(
  db: Db,
  input: { customerId: string; productId: string },
): Promise<{ eligible: boolean; orderId: string | null; alreadyReviewed: boolean }> {
  const [purchase] = await db
    .select({ orderId: schema.orders.id })
    .from(schema.orders)
    .innerJoin(schema.orderItems, eq(schema.orderItems.orderId, schema.orders.id))
    .innerJoin(schema.productVariants, eq(schema.productVariants.id, schema.orderItems.variantId))
    .where(
      and(
        eq(schema.orders.customerId, input.customerId),
        eq(schema.orders.status, "entregue"),
        eq(schema.productVariants.productId, input.productId),
      ),
    )
    .limit(1);
  const [mine] = await db
    .select({ id: schema.productReviews.id })
    .from(schema.productReviews)
    .where(
      and(
        eq(schema.productReviews.customerId, input.customerId),
        eq(schema.productReviews.productId, input.productId),
      ),
    )
    .limit(1);
  return {
    eligible: Boolean(purchase),
    orderId: purchase?.orderId ?? null,
    alreadyReviewed: Boolean(mine),
  };
}

export async function createReview(
  db: Db,
  input: { productId: string; customerId: string; rating: number; title?: string; body: string },
) {
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    throw badRequest("review_rating", "A nota precisa ser de 1 a 5.");
  }
  const body = input.body.trim();
  if (body.length < 3) throw badRequest("review_body", "Escreva um pouco sobre o produto.");
  const title = input.title?.trim() ? input.title.trim().slice(0, 120) : null;

  const eligibility = await getReviewEligibility(db, input);
  if (!eligibility.eligible || !eligibility.orderId) {
    throw forbidden("Só quem comprou e recebeu este item pode avaliar.");
  }
  const purchase = { orderId: eligibility.orderId };

  const [created] = await db
    .insert(schema.productReviews)
    .values({
      productId: input.productId,
      customerId: input.customerId,
      orderId: purchase.orderId,
      rating: input.rating,
      title,
      body,
      status: "pendente",
    })
    .onConflictDoNothing({ target: [schema.productReviews.customerId, schema.productReviews.productId] })
    .returning();
  if (!created) {
    throw conflict("already_reviewed", "Você já avaliou este produto. Uma avaliação por cliente.");
  }
  return created;
}
