// language: TS, file: apps/api/src/services/notifications.ts, target: Fastify 5
import { eq, desc, and, gte, isNull, inArray, count, lt, type SQL } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";

export type NotificationKind =
  | "order_created"
  | "order_paid"
  | "order_cancelled"
  | "order_shipped"
  | "low_stock"
  | "price_change"
  | "new_review"
  | "system";

export type NotificationSeverity = "info" | "warning" | "critical";

export interface Notification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  severity: NotificationSeverity;
  readAt: Date | null;
  createdAt: Date;
}

export interface CreateNotificationInput {
  kind: NotificationKind;
  title: string;
  body?: string;
  severity?: NotificationSeverity;
}

export async function createNotification(db: Db, input: CreateNotificationInput): Promise<Notification> {
  const [created] = await db
    .insert(schema.notifications)
    .values({
      kind: input.kind,
      title: input.title,
      body: input.body ?? null,
      severity: input.severity ?? "info",
    })
    .returning();

  return created as Notification;
}

export async function getRecentNotifications(
  db: Db,
  opts: {
    limit?: number;
    unreadOnly?: boolean;
    since?: Date;
  } = {}
): Promise<Notification[]> {
  const conditions: SQL[] = [];

  if (opts.unreadOnly) {
    conditions.push(isNull(schema.notifications.readAt));
  }

  if (opts.since) {
    conditions.push(gte(schema.notifications.createdAt, opts.since));
  }

  const rows = await db
    .select()
    .from(schema.notifications)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(schema.notifications.createdAt))
    .limit(opts.limit ?? 50);

  return rows as Notification[];
}

export async function markNotificationsRead(db: Db, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;

  const result = await db
    .update(schema.notifications)
    .set({ readAt: new Date() })
    .where(inArray(schema.notifications.id, ids))
    .returning();

  return result.length;
}

export async function getUnreadCount(db: Db): Promise<number> {
  const [row] = await db.select({ count: count() }).from(schema.notifications).where(isNull(schema.notifications.readAt));
  return Number(row?.count ?? 0);
}

export async function deleteNotification(db: Db, id: string): Promise<boolean> {
  const result = await db
    .delete(schema.notifications)
    .where(eq(schema.notifications.id, id))
    .returning();

  return result.length > 0;
}

// Helper functions for common notifications
export async function notifyOrderCreated(db: Db, orderNumber: string, customerName: string, totalCents: number): Promise<Notification> {
  return createNotification(db, {
    kind: "order_created",
    title: "Novo pedido recebido",
    body: `Pedido #${orderNumber} de ${customerName} - ${Math.round(totalCents / 100) / 100} R$`,
    severity: "info",
  });
}

export async function notifyOrderPaid(db: Db, orderNumber: string, customerName: string, totalCents: number): Promise<Notification> {
  return createNotification(db, {
    kind: "order_paid",
    title: "Pagamento aprovado",
    body: `Pedido #${orderNumber} de ${customerName} aprovado - ${Math.round(totalCents / 100) / 100} R$`,
    severity: "info",
  });
}

export async function notifyLowStock(db: Db, productName: string, variantName: string, available: number, minQuantity: number): Promise<Notification> {
  return createNotification(db, {
    kind: "low_stock",
    title: "Estoque baixo",
    body: `${productName} (${variantName}): apenas ${available} unidades disponíveis (mínimo: ${minQuantity})`,
    severity: "warning",
  });
}

export async function notifyNewReview(db: Db, productName: string, rating: number, customerName: string): Promise<Notification> {
  return createNotification(db, {
    kind: "new_review",
    title: "Nova avaliação",
    body: `${productName}: ${rating}⭐ de ${customerName}`,
    severity: "info",
  });
}

export async function cleanupOldNotifications(db: Db, olderThanDays: number = 30): Promise<number> {
  const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);

  const result = await db
    .delete(schema.notifications)
    .where(lt(schema.notifications.createdAt, cutoff))
    .returning();

  return result.length;
}