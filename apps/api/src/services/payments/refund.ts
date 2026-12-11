// language: TS, file: apps/api/src/services/payments/refund.ts, target: Fastify API (Node 22)
/**
 * Estorno pelo painel (PAG-04) — módulo profundo atrás de uma interface:
 * quem chama só diz pagamento + valor + motivo; aqui dentro moram a
 * validação de estado/saldo, a chamada ao adapter do provedor, a gravação
 * em `refunds`, o status do pagamento/pedido e a auditoria.
 *
 * Invariantes:
 *  - só pagamento `aprovado` estorna, e nunca além do restante;
 *  - estorno total leva o pagamento a `estornado` e o pedido a
 *    `reembolsado` pela transição central (que libera a reserva se o
 *    pedido ainda não foi enviado);
 *  - toda tentativa concluída grava auditoria com valor, motivo e autor.
 *
 * Corrida de estorno (desenho atual — sem mudança de schema):
 * `refunds` não tem coluna de status, então a RESERVA pendente é a própria
 * linha de estorno com `providerRefundId IS NULL`, gravada ANTES da chamada
 * ao provedor:
 *   (a) transação curta com `FOR UPDATE` no pagamento: valida
 *       estado/saldo sob lock e insere a reserva — como toda reserva para o
 *       mesmo pagamento passa por esse lock e o saldo é a SOMA de `refunds`
 *       (que já inclui reservas pendentes de concorrentes), um segundo
 *       estorno simultâneo enxerga o valor reservado e é rejeitado ANTES
 *       de chamar o provedor;
 *   (b) chamada ao provedor (`adapter.refund`) fora de transação;
 *   (c) transação final com `FOR UPDATE`: completa a reserva com o
 *       `providerRefundId`, recalcula o total sob lock, marca o pagamento
 *       `estornado` se total, e audita — tudo ou nada.
 * Falha do provedor (exceção ou status ≠ `estornado`) apaga a reserva
 * (compensação) e devolve o erro original. Crash entre (a) e (c) deixa a
 * reserva órfã visível (`providerRefundId IS NULL`): ela continua contando
 * no saldo — fail-closed, bloqueia novo estorno até reconciliação manual —
 * em vez de permitir estorno duplicado no provedor. O preço conhecido:
 * relatórios que somam `refunds` contam a reserva no intervalo entre (a) e
 * (c) (e permanentemente no caso de crash) — aceito em troca de nunca
 * estornar duas vezes no provedor; uma coluna de status separaria os dois
 * estados de forma limpa quando o schema puder mudar.
 * Se o estado do pagamento mudar DURANTE a chamada ao provedor (ex.:
 * chargeback), a reserva ainda é completada — o dinheiro já saiu no
 * provedor e o registro não pode se perder — mas o status do pagamento só
 * é sobrescrito se ainda estiver `aprovado`.
 */
import crypto from "node:crypto";
import { and, eq, isNotNull, isNull, or, sum } from "drizzle-orm";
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

/**
 * Compensação da reserva pendente após falha do provedor. Só apaga linha
 * ainda pendente (`providerRefundId IS NULL`) — nunca um estorno concluído.
 * Falha na compensação é engolida de propósito: a reserva órfã fica visível
 * e bloqueia o restante (fail-closed); o erro que o chamador precisa ver é
 * o da falha do provedor, não o da limpeza.
 */
async function discardReservation(db: Db, reservationId: string): Promise<void> {
  try {
    await db
      .delete(schema.refunds)
      .where(and(eq(schema.refunds.id, reservationId), isNull(schema.refunds.providerRefundId)));
  } catch {
    // Reserva órfã permanece para reconciliação manual (ver cabeçalho do módulo).
  }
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

  // ---- (a) Reserva sob lock: valida estado/saldo e grava o estorno
  // pendente ANTES de qualquer chamada ao provedor. O lock da linha do
  // pagamento serializa reservas concorrentes para o mesmo pagamento, e a
  // soma inclui reservas pendentes já gravadas — o teto é respeitado na
  // entrada, não só na saída.
  const reservationId = crypto.randomUUID();
  const reserved = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(schema.payments).where(eq(schema.payments.id, input.paymentId)).for("update").limit(1);
    if (!locked) throw new RefundError(404, "payment_not_found", "Pagamento não encontrado.");
    if (locked.status !== "aprovado") {
      throw new RefundError(409, "invalid_state", `Pagamento não está aprovado (atual: ${locked.status}) — só pagamento aprovado estorna.`);
    }

    const [sumRow] = await tx
      .select({ value: sum(schema.refunds.amountCents) })
      .from(schema.refunds)
      .where(eq(schema.refunds.paymentId, locked.id));
    const alreadyRefunded = Number(sumRow?.value ?? 0);
    const remaining = locked.amountCents - alreadyRefunded;
    const amount = input.amountCents ?? remaining;
    if (!Number.isInteger(amount) || amount <= 0 || amount > remaining) {
      throw new RefundError(
        400,
        "invalid_amount",
        `Valor de estorno inválido: informe entre R$ 0,01 e R$ ${(remaining / 100).toFixed(2).replace(".", ",")} (restante).`,
      );
    }

    const providerTxId = locked.providerTransactionId?.trim();
    if (!providerTxId) {
      throw new RefundError(409, "missing_provider_tx", "Pagamento sem identificador do provedor — estorno indisponível.");
    }

    await tx.insert(schema.refunds).values({
      id: reservationId,
      paymentId: locked.id,
      amountCents: amount,
      reason,
      providerRefundId: null,
      requestedByUserId: input.actorUserId ?? null,
    });

    return { payment: locked, providerTxId, amount };
  });
  const { payment, providerTxId, amount } = reserved;

  const adapter = deps.adapter ?? getAdapter(payment.provider);
  if (!adapter) {
    await discardReservation(db, reservationId);
    throw new RefundError(503, "gateway_not_configured", `Adapter do provedor ${payment.provider} não registrado.`);
  }

  // ---- (b) Provedor, fora de transação. Falha ⇒ compensação da reserva.
  let providerResult: Awaited<ReturnType<PaymentAdapter["refund"]>>;
  try {
    providerResult = await adapter.refund(providerTxId, amount);
  } catch (e) {
    await discardReservation(db, reservationId);
    throw new RefundError(
      502,
      "gateway_refund_failed",
      `Provedor não concluiu o estorno: ${e instanceof Error ? e.message : "erro desconhecido"}`,
    );
  }
  if (providerResult.status !== "estornado") {
    await discardReservation(db, reservationId);
    throw new RefundError(502, "gateway_refund_failed", "Provedor não confirmou o estorno.");
  }

  // ---- (c) Finalização sob lock: completa a reserva com o
  // `providerRefundId`, recalcula o total (soma inclui esta reserva),
  // marca `estornado` se total e audita — na mesma transação. O dinheiro
  // já saiu no provedor, então mesmo que o pagamento tenha mudado de
  // estado durante a chamada (ex.: chargeback), o registro é completado;
  // só a sobrescrita de status exige `aprovado` ainda vigente.
  const finalized = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(schema.payments).where(eq(schema.payments.id, payment.id)).for("update").limit(1);
    if (!locked) {
      throw new RefundError(409, "invalid_state", "Pagamento mudou de estado durante o estorno.");
    }

    const [row] = await tx
      .update(schema.refunds)
      .set({ providerRefundId: providerResult.providerRefundId })
      .where(and(eq(schema.refunds.id, reservationId), isNull(schema.refunds.providerRefundId)))
      .returning();
    let refundRow = row;
    if (!refundRow) {
      // Reserva sumiu (exclusão externa entre b e c): regrava o estorno já
      // executado no provedor em vez de perder o movimento financeiro.
      const [inserted] = await tx
        .insert(schema.refunds)
        .values({
          id: reservationId,
          paymentId: locked.id,
          amountCents: amount,
          reason,
          providerRefundId: providerResult.providerRefundId,
          requestedByUserId: input.actorUserId ?? null,
        })
        .returning();
      refundRow = inserted;
    }

    // Total CONFIRMADO: concluídos + esta reserva. Reservas pendentes de
    // estornos concorrentes (providerRefundId NULL, outro id) NÃO contam
    // aqui — elas ainda podem falhar no provedor e ser compensadas; contá-las
    // marcaria `estornado` antes de o dinheiro correspondente sair. (Na
    // reserva, item a, elas contam: lá o papel é teto, não confirmação.)
    const [sumRowNow] = await tx
      .select({ value: sum(schema.refunds.amountCents) })
      .from(schema.refunds)
      .where(
        and(
          eq(schema.refunds.paymentId, locked.id),
          or(eq(schema.refunds.id, reservationId), isNotNull(schema.refunds.providerRefundId)),
        ),
      );
    const totalRefunded = Number(sumRowNow?.value ?? 0);
    const full = totalRefunded >= locked.amountCents;

    let paymentStatus = locked.status;
    if (full && locked.status === "aprovado") {
      await tx.update(schema.payments).set({ status: "estornado" }).where(eq(schema.payments.id, locked.id));
      paymentStatus = "estornado";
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

    return { refund: refundRow!, totalRefunded, full, paymentStatus };
  });

  let orderStatus: string | null = null;
  const [ord] = await db
    .select({ status: schema.orders.status })
    .from(schema.orders)
    .where(eq(schema.orders.id, payment.orderId))
    .limit(1);
  orderStatus = ord?.status ?? null;
  if (finalized.full && ord && canTransition(ord.status as OrderStatus, "reembolsado")) {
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
    refund: finalized.refund,
    paymentStatus: finalized.paymentStatus,
    refundedCents: finalized.totalRefunded,
    orderStatus,
  };
}
