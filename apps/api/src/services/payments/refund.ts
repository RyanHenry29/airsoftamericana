// language: TS, file: apps/api/src/services/payments/refund.ts, target: Fastify API (Node 22)
/**
 * Estorno pelo painel (PAG-04) — módulo profundo atrás de uma interface:
 * quem chama só diz pagamento + valor + motivo; aqui dentro moram a
 * validação de estado/saldo, a chamada ao adapter do provedor, a gravação
 * em `refunds`, o status do pagamento/pedido e a auditoria.
 *
 * Invariantes:
 *  - só pagamento `aprovado` estorna, e nunca além do restante;
 *  - sem provedor confirmado (`estornado`), nada é gravado;
 *  - estorno total leva o pagamento a `estornado` e o pedido a
 *    `reembolsado` pela transição central (que libera a reserva se o
 *    pedido ainda não foi enviado);
 *  - toda tentativa grava auditoria com valor, motivo e autor.
 */
import crypto from "node:crypto";
import { eq, sum } from "drizzle-orm";
import { canTransition, type OrderStatus } from "@airsoft/shared";
import type { Db } from "../../db/index.js";
import { schema } from "../../db/index.js";
import { transitionOrderInTx } from "../orders.js";
import { getAdapter, type PaymentAdapter } from "./types.js";

export class RefundError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "RefundError";
  }
}

export interface RefundPaymentInput {
  paymentId: string;
  amountCents?: number;
  reason: string;
  actorUserId?: string | null;
  actorLabel?: string | null;
  ip?: string | null;
}

export interface RefundPaymentResult {
  refund: typeof schema.refunds.$inferSelect;
  paymentStatus: string;
  refundedCents: number;
  orderStatus: string | null;
}

export async function refundPayment(
  db: Db,
  input: RefundPaymentInput,
  deps: { adapter?: PaymentAdapter } = {},
): Promise<RefundPaymentResult> {
  const reason = (input.reason ?? "").trim();
  if (reason.length < 3) {
    throw new RefundError(400, "invalid_input", "Motivo do estorno é obrigatório (mín. 3 caracteres).");
  }

  const [payment] = await db.select().from(schema.payments).where(eq(schema.payments.id, input.paymentId)).limit(1);
  if (!payment) throw new RefundError(404, "payment_not_found", "Pagamento não encontrado.");
  if (payment.status !== "aprovado") {
    throw new RefundError(409, "invalid_state", `Pagamento não está aprovado (atual: ${payment.status}) — só pagamento aprovado estorna.`);
  }

  const [sumRow] = await db
    .select({ value: sum(schema.refunds.amountCents) })
    .from(schema.refunds)
    .where(eq(schema.refunds.paymentId, payment.id));
  const alreadyRefunded = Number(sumRow?.value ?? 0);
  const remaining = payment.amountCents - alreadyRefunded;
  const amount = input.amountCents ?? remaining;
  if (!Number.isInteger(amount) || amount <= 0 || amount > remaining) {
    throw new RefundError(
      400,
      "invalid_amount",
      `Valor de estorno inválido: informe entre R$ 0,01 e R$ ${(remaining / 100).toFixed(2).replace(".", ",")} (restante).`,
    );
  }

  const providerTxId = payment.providerTransactionId?.trim();
  if (!providerTxId) {
    throw new RefundError(409, "missing_provider_tx", "Pagamento sem identificador do provedor — estorno indisponível.");
  }
  const adapter = deps.adapter ?? getAdapter(payment.provider);
  if (!adapter) {
    throw new RefundError(503, "gateway_not_configured", `Adapter do provedor ${payment.provider} não registrado.`);
  }

  let providerResult: Awaited<ReturnType<PaymentAdapter["refund"]>>;
  try {
    providerResult = await adapter.refund(providerTxId, amount);
  } catch (e) {
    throw new RefundError(
      502,
      "gateway_refund_failed",
      `Provedor não concluiu o estorno: ${e instanceof Error ? e.message : "erro desconhecido"}`,
    );
  }
  if (providerResult.status !== "estornado") {
    throw new RefundError(502, "gateway_refund_failed", "Provedor não confirmou o estorno.");
  }

  const totalRefunded = alreadyRefunded + amount;
  const full = totalRefunded >= payment.amountCents;

  const refund = await db.transaction(async (tx) => {
    // Recheck sob lock da linha: outro estorno concorrente não passa do teto.
    const [locked] = await tx.select().from(schema.payments).where(eq(schema.payments.id, payment.id)).for("update");
    if (!locked || locked.status !== "aprovado") {
      throw new RefundError(409, "invalid_state", "Pagamento mudou de estado durante o estorno.");
    }
    const [sumRowNow] = await tx
      .select({ value: sum(schema.refunds.amountCents) })
      .from(schema.refunds)
      .where(eq(schema.refunds.paymentId, payment.id));
    if (alreadyRefunded + amount > payment.amountCents || Number(sumRowNow?.value ?? 0) + amount > payment.amountCents) {
      throw new RefundError(400, "invalid_amount", "Estorno excede o valor restante do pagamento.");
    }

    const [row] = await tx
      .insert(schema.refunds)
      .values({
        id: crypto.randomUUID(),
        paymentId: payment.id,
        amountCents: amount,
        reason,
        providerRefundId: providerResult.providerRefundId,
        requestedByUserId: input.actorUserId ?? null,
      })
      .returning();

    if (full) {
      await tx.update(schema.payments).set({ status: "estornado" }).where(eq(schema.payments.id, payment.id));
    }

    await tx.insert(schema.auditLogs).values({
      id: crypto.randomUUID(),
      actorUserId: input.actorUserId ?? null,
      actorLabel: input.actorLabel ?? null,
      action: "payment.refunded",
      entity: "payments",
      entityId: payment.id,
      afterJson: JSON.stringify({
        amountCents: amount,
        reason,
        providerRefundId: providerResult.providerRefundId,
        totalRefundedCents: totalRefunded,
        fullRefund: full,
      }),
      ip: input.ip ?? null,
      createdAt: new Date(),
    });

    return row!;
  });

  let orderStatus: string | null = null;
  const [ord] = await db
    .select({ status: schema.orders.status })
    .from(schema.orders)
    .where(eq(schema.orders.id, payment.orderId))
    .limit(1);
  orderStatus = ord?.status ?? null;
  if (full && ord && canTransition(ord.status as OrderStatus, "reembolsado")) {
    await db.transaction(async (tx) => {
      await transitionOrderInTx(tx as unknown as Db, {
        orderId: payment.orderId,
        to: "reembolsado",
        reason: `Estorno total: ${reason}`,
        actorUserId: input.actorUserId ?? undefined,
        actorLabel: input.actorLabel ?? undefined,
        ip: input.ip ?? undefined,
      });
    });
    orderStatus = "reembolsado";
  }

  return {
    refund,
    paymentStatus: full ? "estornado" : payment.status,
    refundedCents: totalRefunded,
    orderStatus,
  };
}
