// language: TS, file: apps/api/src/services/reviews.ts, target: Fastify 5 + drizzle
// Avaliações de compradores (PDP-04): só quem comprou E recebeu o item avalia;
// nasce pendente e só "aprovado" (moderação no admin) aparece na loja.
import { and, desc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { decodeHtmlEntities } from "@airsoft/shared";
import { notifyNewReview } from "./notifications.js";

export interface PublicReview {
  id: string;
  rating: number;
  title: string | null;
  body: string;
  customerName: string;
  customerId: string;
  createdAt: Date;
  /** "Recomenda o produto?" — null quando o cliente não respondeu. */
  recommended: boolean | null;
  hasPhoto: boolean;
  /** URL pública da foto (só com avaliação aprovada); bytes nunca vão para JSON. */
  photoUrl: string | null;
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
      customerId: schema.productReviews.customerId,
      recommended: schema.productReviews.recommended,
      // Só o mime — os bytes da foto nunca entram na listagem pública.
      photoMime: schema.productReviews.photoMime,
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
    customerId: r.customerId,
    createdAt: r.createdAt,
    recommended: r.recommended ?? null,
    hasPhoto: r.photoMime != null,
    photoUrl: r.photoMime != null ? `/api/store/reviews/${r.id}/photo` : null,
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

export async function createReview(
  db: Db,
  input: {
    productId: string;
    customerId: string;
    rating: number;
    title?: string;
    body: string;
    recommended?: boolean | null;
    /** Foto já validada/transcodada pela rota (magic bytes + tamanho). */
    photoBuffer?: Buffer | null;
    photoMime?: string | null;
  },
) {
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    throw badRequest("review_rating", "A nota precisa ser de 1 a 5.");
  }
  const body = input.body.trim();
  if (body.length < 3) throw badRequest("review_body", "Escreva um pouco sobre o produto.");
  const title = input.title?.trim() ? input.title.trim().slice(0, 120) : null;

  // Só comprador com pedido entregue contendo o produto avalia (PDP-04).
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
  if (!purchase) {
    throw forbidden("Só quem comprou e recebeu este item pode avaliar.");
  }

  const [created] = await db
    .insert(schema.productReviews)
    .values({
      productId: input.productId,
      customerId: input.customerId,
      orderId: purchase.orderId,
      rating: input.rating,
      title,
      body,
      recommended: input.recommended ?? null,
      photoBytes: input.photoBuffer ?? null,
      photoMime: input.photoBuffer ? (input.photoMime ?? null) : null,
      status: "pendente",
    })
    .onConflictDoNothing({ target: [schema.productReviews.customerId, schema.productReviews.productId] })
    .returning();
  if (!created) {
    throw conflict("already_reviewed", "Você já avaliou este produto. Uma avaliação por cliente.");
  }
  return created;
}

export interface ModerateReviewInput {
  id: string;
  status: "aprovado" | "rejeitado";
  adminUserId: string;
}

/**
 * Aprova ou rejeita uma avaliação pendente. Dispara notificação quando aprovada.
 */
export async function moderateReview(db: Db, input: ModerateReviewInput): Promise<void> {
  if (input.status !== "aprovado" && input.status !== "rejeitado") {
    throw badRequest("status_invalid", "Status deve ser 'aprovado' ou 'rejeitado'.");
  }

  const [updated] = await db
    .update(schema.productReviews)
    .set({
      status: input.status,
      moderatedAt: new Date(),
      moderatedBy: input.adminUserId,
    })
    .where(eq(schema.productReviews.id, input.id))
    .returning();

  if (!updated) {
    throw notFound("Avaliação não encontrada");
  }

  // Notificar admin quando avaliação é aprovada
  if (input.status === "aprovado") {
    const [prodRow] = await db
      .select({ name: schema.products.name })
      .from(schema.products)
      .where(eq(schema.products.id, updated.productId))
      .limit(1);

    const [custRow] = await db
      .select({ name: schema.customers.name })
      .from(schema.customers)
      .where(eq(schema.customers.id, updated.customerId))
      .limit(1);

    await notifyNewReview(
      db,
      prodRow?.name ?? "Produto",
      updated.rating,
      firstName(custRow?.name ?? "Cliente"),
    );
  }
}
