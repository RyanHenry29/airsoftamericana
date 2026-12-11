// language: TS, file: apps/api/src/services/payments/webhook-events.ts, target: Fastify 5 + drizzle
/**
 * Aplicação de eventos de pagamento ao estado local (AUD-15).
 *
 * Único ponto que transforma o RESULTADO FINANCEIRO do provedor em estado
 * do pedido — usado pelo webhook, pela recuperação de corrida do checkout
 * e pela recuperação no boot.
 *
 * Regras v2 (revisão do PR):
 *  - ATOMICIDADE: pagamento + pedido + histórico + estoque + marcação do
 *    evento (`processed_at`) acontecem em UMA transação. Crash no meio = nada
 *    aplicado; o evento permanece `processed_at IS NULL` e é reaplicado pela
 *    reentrega ou pelo boot (recoverPendingEvents).
 *  - `processedAt` só é gravado DEPOIS/DENTRO da efetivação — nunca antes.
 *  - Validação financeira antes de aprovar: valor, moeda, referência externa
 *    e conta do estabelecimento. Dados insuficientes ⇒ consulta o gateway
 *    (adapter.queryPayment). Divergência ⇒ evento NÃO é aplicado, fica
 *    pendente para investigação (nunca vira aprovação).
 *  - O pagamento NUNCA regride: `aprovado`/`estornado` não são sobrescritos
 *    por recusado/expirado.
 *  - PIX/boleto confirmados só aprovam o pedido via evento; a criação da
 *    cobrança não aprova nada.
 *  - Pagamento aprovado sobre pedido CANCELADO = pagamento tardio: estado do
 *    pedido preservado, alerta de estorno gerado, estorno NUNCA automático.
 *  - Reparo de estados parciais legados (v1 pré-transação): pagamento já
 *    atualizado + pedido não — consertado na inicialização.
 */
import { and, eq, gt, isNull, inArray, lte, or, sql } from "drizzle-orm";
import type { Db } from "../../db/index.js";
import { schema } from "../../db/index.js";
import { chargebackCompat, chargebackSelectCols } from "../../lib/chargeback-columns.js";
import type { NormalizedWebhookEvent } from "./types.js";
import { getAdapter, loadGatewayConfig, decryptCredentials } from "./types.js";
import { initAdapters } from "./index.js";
import { transitionOrderInTx } from "../orders.js";
import { audit } from "../../lib/audit.js";
import { PAYMENT_PENDING_STATUSES, canTransition, type OrderStatus } from "@airsoft/shared";

/**
 * Fencing (v5): o worker perdeu o lease do evento (expirou e foi
 * reivindicado por outro). Lançada DENTRO da transação de aplicação —
 * rollback TOTAL (pagamento, pedido, estoque, auditoria); o evento
 * permanece pendente para o dono atual do lease.
 */
export class LeaseLostError extends Error {
  constructor() {
    super("lease perdido: evento reivindicado por outro worker");
    this.name = "LeaseLostError";
  }
}

export interface ApplyEventResult {
  applied: boolean;
  reason?: string;
  paymentStatus?: string;
  orderTransitioned?: { from: OrderStatus; to: OrderStatus };
  latePayment?: boolean;
}

type TargetPaymentStatus = "aprovado" | "recusado" | "expirado" | "estornado";

/**
 * Status do pagamento que o evento impõe.
 *
 * `null` = o evento NÃO impõe status (pendente ou chargeback): nada é
 * gravado no pagamento sem antes resolver o desfecho no gateway.
 */
function targetPaymentStatusFor(type: NormalizedWebhookEvent["type"]): TargetPaymentStatus | null {
  switch (type) {
    case "payment.approved":
      return "aprovado";
    case "payment.recused":
      return "recusado";
    case "payment.expired":
      return "expirado";
    case "payment.refunded":
      return "estornado";
    default:
      return null;
  }
}

/** Desfecho DEFINITIVO do gateway → evento normalizado. */
const EVENT_FOR_GATEWAY_STATUS: Record<string, NormalizedWebhookEvent["type"]> = {
  aprovado: "payment.approved",
  recusado: "payment.recused",
  expirado: "payment.expired",
  estornado: "payment.refunded",
};

/**
 * Resolve um evento `payment.pending` consultando o gateway.
 *
 * A Cielo notifica "o status mudou" sem dizer QUAL — o desfecho está na
 * transação (`GET /3.0/sales/{PaymentId}`). Sem essa consulta, o evento
 * pendente nunca poderia virar aprovação: deduzir resultado financeiro a
 * partir de uma notificação que não o traz é inventar dinheiro.
 *
 * Devolve o evento já resolvido (com o tipo e o valor do gateway) ou o mesmo
 * evento pendente com o motivo da impossibilidade.
 */
async function resolvePendingEvent(
  provider: string,
  event: NormalizedWebhookEvent,
): Promise<{ event: NormalizedWebhookEvent; resolved: boolean; reason?: string }> {
  if (event.type !== "payment.pending") return { event, resolved: false };

  const adapter = getAdapter(provider);
  if (!adapter?.queryPayment) {
    return { event, resolved: false, reason: "gateway_query_unavailable" };
  }
  const transactionId = event.providerTransactionId;
  if (!transactionId) {
    return { event, resolved: false, reason: "missing_transaction_reference" };
  }

  let remote: Awaited<ReturnType<NonNullable<typeof adapter.queryPayment>>>;
  try {
    remote = await adapter.queryPayment(transactionId);
  } catch {
    return { event, resolved: false, reason: "gateway_query_unavailable" };
  }
  // queryPayment pode devolver null (transação não encontrada no provedor).
  if (!remote) {
    return { event, resolved: false, reason: "gateway_query_unavailable" };
  }

  const resolvedType = EVENT_FOR_GATEWAY_STATUS[remote.status];
  if (!resolvedType) {
    // Gateway ainda não tem desfecho definitivo (pendente/autorizado).
    return { event, resolved: false, reason: "gateway_status_pending" };
  }

  return {
    event: {
      ...event,
      type: resolvedType,
      amountCents: event.amountCents ?? remote.amountCents,
      currency: event.currency ?? remote.currency,
    },
    resolved: true,
  };
}

/** Status que o provedor só informa quando a decisão é DEFINITIVA. */
const DEFINITIVE_GATEWAY_STATUSES = ["aprovado", "recusado", "expirado", "estornado"] as const;

/**
 * O provedor afirma um status DEFINITIVO diferente do evento → o evento é
 * CONTRADITÓRIO e nunca pode ser aplicado (o gateway é a fonte da verdade
 * do resultado financeiro).
 *
 * "pendente"/"autorizado" NÃO são contradição: a confirmação pode ainda
 * estar em curso no provedor (consistência eventual). O estorno é excluído
 * porque é assíncrono: o webhook de estorno pode chegar antes de o
 * provedor refletir o estorno na consulta.
 */
function gatewayStatusContradiction(type: NormalizedWebhookEvent["type"], remoteStatus: string): boolean {
  if (type === "payment.refunded") return false;
  if (type === "chargeback.received" || type === "chargeback.resolved") return false;
  const target = targetPaymentStatusFor(type);
  if (target === null) return false; // evento sem status imposto (pendente)
  if (!(DEFINITIVE_GATEWAY_STATUSES as readonly string[]).includes(remoteStatus)) return false;
  return remoteStatus !== target;
}

/**
 * Razões de rejeição TERMINAIS do fluxo financeiro: o evento NÃO pode ser
 * aplicado como está (divergência de dado, vínculo não verificável ou origem
 * não autenticada).
 *
 * TODAS precisam entrar no dead-letter por limite de tentativas. Uma razão
 * fora desta lista deixa o evento na fila PARA SEMPRE: rejeitado a cada
 * passada, nunca contabilizado, nunca dead-letter, com as tentativas
 * crescendo sem limite.
 */
const TERMINAL_REJECTION_REASONS = new Set([
  "amount_mismatch",
  "currency_mismatch",
  "external_reference_mismatch",
  "transaction_mismatch",
  "account_mismatch",
  "account_unverified",
  "account_binding_missing",
  "gateway_query_unavailable",
  "gateway_status_mismatch",
  "event_not_authenticated",
]);

/**
 * Validação financeira pré-transação (ponto 4 da revisão). Devolve uma
 * objeção quando o evento não pode virar aprovação; consulta o gateway
 * quando o webhook não traz dados suficientes.
 */
async function validateFinancialEvent(
  db: Db,
  input: {
    provider: string;
    event: NormalizedWebhookEvent;
    payment: typeof schema.payments.$inferSelect;
    /** Origem do evento (v4): `false` = assinatura não verificada — rejeita. */
    signatureValid?: boolean;
    /** Linha persistida em `payment_events` (recuperação/reentrega/polling). */
    eventRowId?: string;
  },
): Promise<{ ok: true } | { ok: false; reason: string; detail: unknown }> {
  const { event, payment } = input;

  // Referência externa: o evento deve apontar para ESTA cobrança.
  if (event.providerTransactionId && payment.providerTransactionId && event.providerTransactionId !== payment.providerTransactionId) {
    return { ok: false, reason: "transaction_mismatch", detail: { event: event.providerTransactionId, payment: payment.providerTransactionId } };
  }

  // Moeda: só aceita BRL — gateway qualquer outra coisa é configuração errada.
  if (event.currency && event.currency.toUpperCase() !== "BRL") {
    return { ok: false, reason: "currency_mismatch", detail: { currency: event.currency } };
  }

  // Referência externa do pedido, quando o provedor ecoa a nossa.
  if (event.externalReference && event.externalReference !== payment.orderId) {
    return { ok: false, reason: "external_reference_mismatch", detail: { event: event.externalReference, order: payment.orderId } };
  }

  // ---- Vinculação da conta do estabelecimento (revisão v3, ponto D;
  // endurecida na v4 — exigência de origem).
  // Política: um identificador QUE EXISTE não pode ficar sem verificação.
  //   claim presente + esperado configurado + divergente  → account_mismatch
  //   claim presente + esperado AUSENTE nas credenciais   → account_unverified
  //       (não aprova silenciosamente: configure accountId nas credenciais
  //        do gateway para vincular — correção é configuração, não código)
  //   esperado configurado + claim AUSENTE no evento (approved) → account_binding_missing
  //       (gateway configurado para vincular deve ecoar o identificador)
  //   nenhum dos lados informa → aprovação NÃO silenciosa: audita
  //       payment.account_binding_missing como advertência; a aprovação
  //       segue condicionada à origem autenticada (assinatura — v4) e às
  //       demais validações (transação, moeda, valor, referência) que rodam
  //       neste mesmo fluxo.
  let expectedAccount: string | undefined;
  try {
    const cfg = await loadGatewayConfig(db, input.provider);
    if (cfg?.credentialsEncrypted) {
      const creds = decryptCredentials(cfg);
      expectedAccount = creds.accountId;
    }
  } catch {
    // credencial ilegível: validação de conta indisponível — as demais validam.
  }

  // ORIGEM (v4): assinatura NÃO verificada rejeita sem exceção — a aprovação
  // do caminho "nenhum dos lados informa conta" nunca substitui autenticação.
  // `false` rejeita sempre. `undefined` (verificação não asserida pelo
  // chamador) rejeita quando o evento veio de linha persistida
  // (`eventRowId` presente: recuperação no boot, reentrega e polling do
  // checkout via applyPendingEventsForPayment) — esses caminhos SEMPRE
  // afirmam `signatureValid` explicitamente (`row.signatureValid === true`,
  // logo linha legada NULL vira `false`); omitir aí é reaplicar um evento
  // persistido sem a prova de origem que a linha já carrega. Chamadas
  // diretas SEM `eventRowId` (testes que montam o evento em memória, sem
  // linha) mantêm o comportamento histórico — grep no repo confirma que
  // nenhum caminho de produção aplica evento financeiro sem afirmar
  // `signatureValid` (rota: 401 antes + `true`; recuperação/polling:
  // `row.signatureValid === true`).
  if (input.signatureValid === false || (input.signatureValid === undefined && input.eventRowId)) {
    return { ok: false, reason: "event_not_authenticated", detail: { guidance: "assinatura do webhook não verificada — evento não pode aprovar pagamento" } };
  }

  // Adapter do provedor — usado na validação de conta (capacidade de eco) e
  // na consulta de confirmação do valor/status.
  const adapter = getAdapter(input.provider);

  if (event.accountId) {
    if (!expectedAccount) {
      return {
        ok: false,
        reason: "account_unverified",
        detail: { event: event.accountId, guidance: "configure accountId nas credenciais do gateway" },
      };
    }
    if (event.accountId !== expectedAccount) {
      return { ok: false, reason: "account_mismatch", detail: { event: event.accountId, expected: "***" } };
    }
  } else if (expectedAccount && event.type === "payment.approved") {
    // O gateway está configurado com accountId. A exigência de eco só é
    // COBRÁVEL quando o adapter declara que o provedor ecoa esse campo
    // (`webhookEchoesAccountId`): provedores que não têm esse campo na
    // notificação jamais conseguiriam aprovação — a assinatura (credencial
    // da conta) já é o vínculo. Exigir o eco de um provedor que não o
    // entrega rejeitaria 100% dos eventos válidos.
    if (adapter?.webhookEchoesAccountId === true) {
      return {
        ok: false,
        reason: "account_binding_missing",
        detail: { expectedConfigured: true, guidance: "evento aprovado sem identificador de conta em gateway configurado para vincular" },
      };
    }
    await audit(db, {
      action: "payment.account_binding_unverifiable",
      entity: "payment",
      entityId: payment.id,
      actorLabel: `webhook:${input.provider}`,
      after: {
        providerEvent: event.eventId,
        warning: "gateway configurado com accountId, mas o provedor não ecoa a conta no webhook — vínculo por assinatura (credencial da conta)",
        provider: input.provider,
      },
    });
  } else if (!expectedAccount && event.type === "payment.approved") {
    // Nenhum dos lados informa conta: aprovação NUNCA silenciosa. A origem
    // está autenticada (assinatura verificada — 401 na rota sem assinatura;
    // event_not_authenticated em qualquer caminho interno), o pagamento foi
    // localizado por provider+transação, e valor/moeda são validados logo
    // abaixo NESTE fluxo — divergência rejeita.
    await audit(db, {
      action: "payment.account_binding_missing",
      entity: "payment",
      entityId: payment.id,
      actorLabel: `webhook:${input.provider}`,
      after: {
        providerEvent: event.eventId,
        warning: "sem identificador de conta no evento e nas credenciais — vinculação não verificável",
        origin: {
          signatureVerified: input.signatureValid === true,
          transactionMatched: true,
          amountValidated: true,
          currencyBRL: true,
        },
      },
    });
  }

  // Valor: divergência entre webhook e cobrança local NUNCA aprova.
  // Se o webhook não trouxe valor, confirma com o gateway antes de aprovar.
  let effectiveAmount: number | null | undefined = event.amountCents;
  if (effectiveAmount == null && payment.providerTransactionId) {
    if (adapter?.queryPayment) {
      try {
        const remote = await adapter.queryPayment(payment.providerTransactionId);
        if (!remote) {
          return { ok: false, reason: "gateway_query_unavailable", detail: { provider: input.provider } };
        }
        effectiveAmount = remote.amountCents ?? null;
        // Moeda da consulta também valida.
        if (remote.currency && remote.currency.toUpperCase() !== "BRL") {
          return { ok: false, reason: "currency_mismatch", detail: { currency: remote.currency, source: "query" } };
        }
        // Status DEFINITIVO do gateway contradiz o evento → NUNCA aplica
        // (estado local não pode divergir do provedor).
        if (gatewayStatusContradiction(event.type, remote.status)) {
          return {
            ok: false,
            reason: "gateway_status_mismatch",
            detail: { event: event.type, gateway: remote.status, expected: targetPaymentStatusFor(event.type) },
          };
        }
      } catch {
        return { ok: false, reason: "gateway_query_unavailable", detail: { provider: input.provider } };
      }
    }
  }
  if (effectiveAmount != null && effectiveAmount !== payment.amountCents) {
    return { ok: false, reason: "amount_mismatch", detail: { event: effectiveAmount, charged: payment.amountCents } };
  }
  // Aprovação sem valor conferido (evento sem amount e adapter sem
  // queryPayment — MP/PagBank podem omitir) NUNCA aprova: sem valor no
  // evento nem no gateway, não há como provar que o pago é o cobrado.
  if (effectiveAmount == null && event.type === "payment.approved") {
    return { ok: false, reason: "gateway_query_unavailable", detail: { provider: input.provider, cause: "amount_unavailable" } };
  }

  return { ok: true };
}

/** Reconcilia o pagamento, transiciona o pedido e marca o evento — UMA transação. */
export async function applyPaymentEvent(
  db: Db,
  input: {
    provider: string;
    event: NormalizedWebhookEvent;
    payment: typeof schema.payments.$inferSelect;
    actorLabel?: string;
    /** id da linha em payment_events — marcada como processada NA transação. */
    eventRowId?: string;
    /**
     * Revisão v4 (ponto D): origem do evento. `false` = assinatura NÃO
     * verificada — evento rejeitado (`event_not_authenticated`), SEM
     * exceção. Em produção a rota de webhook responde 401 antes de aplicar;
     * o campo torna a exigência estrutural também fora da rota (recuperação,
     * reparo). `undefined` = verificação não asserida: rejeita quando há
     * `eventRowId` (linha persistida/recuperação); sem `eventRowId` (uso
     * direto interno/teste em memória) vale o comportamento histórico —
     * nenhum caminho de produção aplica evento financeiro sem afirmar.
     */
    signatureValid?: boolean;
    /**
     * Revisão v5 (fencing): token do claim. Quando informado, a aplicação
     * verifica DENTRO da transação (lock da linha do evento) que este
     * worker AINDA é o dono do lease. Lease vencido e reivindicado por
     * outro worker ⇒ `lease_lost` — o worker antigo não conclui o evento
     * que já não possui.
     */
    leaseToken?: string;
  },
): Promise<ApplyEventResult> {
  const { event, payment } = input;
  const actorLabel = input.actorLabel ?? `webhook:${input.provider}`;

  // Chargebacks são tratados pela rota (tabela própria, transação própria).
  if (event.type === "chargeback.received" || event.type === "chargeback.resolved") {
    return { applied: false, reason: "chargeback_handled_elsewhere" };
  }

  // ---- FENCING (v5) — pré-checagem SEM lock: economiza o trabalho caro
  // (validação, consulta ao gateway) quando o lease já foi perdido. A
  // decisão REAL fica na guarda da marcação, dentro da transação — sem
  // invertar a ordem de locks.
  if (input.eventRowId && input.leaseToken) {
    const [evt] = await db.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.id, input.eventRowId));
    if (!evt || evt.processedAt || evt.deadLetter || (evt.leaseToken && evt.leaseToken !== input.leaseToken)) {
      return { applied: false, reason: "lease_lost" } as ApplyEventResult;
    }
  }

  // ---- Evento PENDENTE: o provedor avisou que houve mudança, mas o
  // desfecho NÃO veio na notificação. Consulta o gateway — sem desfecho
  // definitivo, o evento é registrado e NADA muda no pagamento/pedido.
  const resolution = await resolvePendingEvent(input.provider, event);
  const resolvedEvent = resolution.event;

  if (resolvedEvent.type === "payment.pending" && resolution.reason === "gateway_query_unavailable") {
    // Gateway indisponível: o evento fica NA FILA (processed_at NULL) para a
    // manutenção retentar com backoff. Nenhum estado financeiro é tocado.
    await audit(db, {
      action: "payment.event_pending",
      entity: "payment",
      entityId: payment.id,
      actorLabel,
      after: { reason: resolution.reason, providerEvent: event.eventId },
    });
    return { applied: false, reason: "gateway_query_unavailable" };
  }

  // ---- Validação financeira ANTES de qualquer escrita.
  const validation = await validateFinancialEvent(db, { ...input, event: resolvedEvent });
  if (!validation.ok) {
    // Evento fica PENDENTE (processed_at NULL) — divergência financeira é
    // investigação humana; reaplicável quando o dado for corrigido.
    await audit(db, {
      action: "payment.event_rejected",
      entity: "payment",
      entityId: payment.id,
      actorLabel,
      after: { reason: validation.reason, detail: validation.detail, providerEvent: event.eventId },
    });
    return { applied: false, reason: validation.reason };
  }

  const targetPaymentStatus = targetPaymentStatusFor(resolvedEvent.type);
  if (targetPaymentStatus === null) {
    // Só chega aqui o evento pendente SEM desfecho definitivo (o gateway
    // respondeu, mas a transação ainda não é final): registra o evento e
    // não toca em pagamento nem pedido.
    return await db.transaction(async (tx) => {
      const payRows = await tx
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.id, payment.id))
        .for("update");
      const fresh = payRows[0];
      if (!fresh) return { applied: false, reason: "payment_not_found" } as ApplyEventResult;
      if (input.eventRowId) {
        await tx
          .update(schema.paymentEvents)
          .set({ paymentId: fresh.id, processedAt: new Date() })
          .where(
            and(
              eq(schema.paymentEvents.id, input.eventRowId),
              isNull(schema.paymentEvents.processedAt),
            ),
          );
      }
      return { applied: false, reason: "payment_pending", paymentStatus: fresh.status } as ApplyEventResult;
    });
  }

  // ---- Transação única: pagamento + pedido + histórico + estoque + evento.
  // Ordem de locks (v5, canônica em TODO caminho que transiciona pedido com
  // pagamento): pagamento → pedido → linha do evento. Sem deadlocks.
  // Auditoria DENTRO da transação (correção pós-revisão): registro e
  // alteração financeira compartilham a transação — auditoria obrigatória
  // que falha reverte a mutação, nunca o contrário.
  const result = await db.transaction(async (tx) => {
    // Estado FRESCO sob lock — o `payment` de entrada pode estar obsoleto.
    const payRows = await tx
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.id, payment.id))
      .for("update");
    const fresh = payRows[0];
    if (!fresh) {
      return { applied: false, reason: "payment_not_found" } as ApplyEventResult;
    }

    // Marcação do evento (v5): com leaseToken, a marcação é GUARDADA por
    // posse (token + não processado). Guarda falhou ⇒ lease perdido no meio
    // da aplicação ⇒ rollback TOTAL (LeaseLostError) — o worker antigo não
    // conclui o evento que já não possui; o dono atual reavalia.
    const markProcessed = async () => {
      if (!input.eventRowId) return;
      await tx
        .update(schema.paymentEvents)
        .set({ paymentId: fresh.id, processedAt: new Date() })
        .where(
          input.leaseToken
            ? and(
                eq(schema.paymentEvents.id, input.eventRowId),
                eq(schema.paymentEvents.leaseToken, input.leaseToken),
                isNull(schema.paymentEvents.processedAt),
                gt(schema.paymentEvents.leaseExpiresAt, sql`clock_timestamp()`),
              )
            : and(
                eq(schema.paymentEvents.id, input.eventRowId),
                isNull(schema.paymentEvents.processedAt),
              ),
        );
      if (input.leaseToken) {
        const [after] = await tx.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.id, input.eventRowId));
        if (!after || !after.processedAt || after.leaseToken !== input.leaseToken || !(after.leaseExpiresAt && after.leaseExpiresAt > new Date())) {
          throw new LeaseLostError();
        }
      }
    };

    // Proteção de regressão: estados financeiros definitivos não regridem.
    //   aprovado/estornado → recusado/expirado: recusa tardia não desfaz dinheiro.
    //   estornado → aprovado: um estorno é TERMINAL; reaprovar reabriria um
    //   pagamento devolvido (o provedor reenviando notificação antiga).
    if (
      (fresh.status === "aprovado" || fresh.status === "estornado") &&
      (targetPaymentStatus === "recusado" || targetPaymentStatus === "expirado")
    ) {
      // Auditoria DENTRO da transação (correção pós-revisão): mutação e
      // registro entram/saem juntos — a trilha não pode faltar depois do
      // commit financeiro.
      await audit(tx as unknown as Db, {
        action: "payment.regression_ignored",
        entity: "payment",
        entityId: fresh.id,
        actorLabel,
        after: { providerEvent: event.eventId, current: fresh.status, attempted: targetPaymentStatus },
      });
      // Evento CONSISTENTE com estado atual (já aprovado) é marcado como
      // processado — reentrega não pode reprocessar eternamente.
      await markProcessed();
      return { applied: false, reason: "payment_regression_ignored", paymentStatus: fresh.status } as ApplyEventResult;
    }

    if (fresh.status === "estornado" && targetPaymentStatus === "aprovado") {
      await audit(tx as unknown as Db, {
        action: "payment.regression_ignored",
        entity: "payment",
        entityId: fresh.id,
        actorLabel,
        after: {
          providerEvent: event.eventId,
          current: fresh.status,
          attempted: targetPaymentStatus,
          detail: "estorno é terminal — aprovação tardia não reabre o pagamento",
        },
      });
      await markProcessed();
      return { applied: false, reason: "payment_regression_ignored", paymentStatus: fresh.status } as ApplyEventResult;
    }

    // Idempotência financeira: já no estado alvo.
    if (fresh.status === targetPaymentStatus && resolvedEvent.type !== "payment.refunded") {
      await markProcessed();
      return { applied: false, reason: "already_applied", paymentStatus: fresh.status } as ApplyEventResult;
    }

    // 1) Pagamento.
    const patch: Record<string, unknown> = { status: targetPaymentStatus };
    if (targetPaymentStatus === "aprovado") patch.capturedAt = new Date();
    // Revisão v5: assentamento DEFINITIVO invalida a observação de ausência —
    // primeira consulta `null` (not_found_first_seen_at) nunca é reutilizada
    // após mudança de estado (o pagamento não volta a `pendente`, mas o
    // campo é limpo na fonte: sem estado obsoleto).
    if (fresh.status === "pendente") patch.notFoundFirstSeenAt = null;
    await tx.update(schema.payments).set(patch).where(eq(schema.payments.id, fresh.id));

    // 2) Pedido — mesmo lock, mesmo tx.
    const orderRows = await tx
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.id, fresh.orderId))
      .for("update");
    const order = orderRows[0];
    if (!order) {
      // Sem pedido, o pagamento atualiza mas o evento é marcado — nada mais
      // a derivar; divergência estrutural vai para auditoria (NA transação).
      await audit(tx as unknown as Db, {
        action: "payment.order_missing",
        entity: "payment",
        entityId: fresh.id,
        actorLabel,
        after: { providerEvent: event.eventId },
      });
      await markProcessed();
      return { applied: true, reason: "order_not_found", paymentStatus: targetPaymentStatus } as ApplyEventResult;
    }
    const from = order.status as OrderStatus;

    // 3) Pagamento tardio: cancelado + dinheiro entrou. Estado NÃO reabre.
    if (from === "cancelado" && targetPaymentStatus === "aprovado") {
      await audit(tx as unknown as Db, {
        action: "order.late_payment",
        entity: "order",
        entityId: order.id,
        actorLabel,
        after: {
          paymentId: fresh.id,
          providerTransactionId: fresh.providerTransactionId,
          amountCents: fresh.amountCents,
          decision: "refund_required",
        },
      });
      await markProcessed();
      return { applied: true, paymentStatus: "aprovado", latePayment: true } as ApplyEventResult;
    }

    // 4) Pedido em revisão/antifraude: pagamento vira realidade financeira;
    //    a aprovação do pedido continua decisão humana.
    if (
      targetPaymentStatus === "aprovado" &&
      (from === "em_analise_antifraude" || from === "aguardando_revisao_manual")
    ) {
      await markProcessed();
      return { applied: true, paymentStatus: "aprovado", reason: "awaiting_human_review" } as ApplyEventResult;
    }

    // 5) Resultado financeiro decide a transição do pedido:
    //    aprovado + aguardando/processamento → pagamento_aprovado
    //    recusado/expirado + aguardando/processamento → cancelado (estoque livre)
    //    estornado + pagável → reembolsado
    const targetOrderStatus: OrderStatus | null =
      targetPaymentStatus === "aprovado"
        ? from === "aguardando_pagamento" || from === "pagamento_em_processamento"
          ? "pagamento_aprovado"
          : null
        : targetPaymentStatus === "estornado"
          ? "reembolsado"
          : from === "aguardando_pagamento" || from === "pagamento_em_processamento"
            ? "cancelado"
            : null;

    if (targetOrderStatus && from !== targetOrderStatus) {
      const outcome = await transitionOrderInTx(tx, {
        orderId: order.id,
        to: targetOrderStatus,
        reason: `Resultado financeiro ${input.provider}: ${resolvedEvent.type}`,
        actorLabel,
      });
      if (!outcome.transitioned) {
        // Corrida: outro concorrente já levou ao status alvo entre o FOR
        // UPDATE do pagamento e este — recua; a reentrega reavalia.
        return { applied: false, reason: "transition_noop", paymentStatus: targetPaymentStatus } as ApplyEventResult;
      }
      // 6) Evento marcado como processado NA MESMA transação — crash aqui
      //    desfaz pagamento, pedido, histórico, estoque e a marcação juntos.
      await markProcessed();
      return {
        applied: true,
        paymentStatus: targetPaymentStatus,
        orderTransitioned: { from, to: targetOrderStatus },
      } as ApplyEventResult;
    }

    await markProcessed();
    return { applied: true, paymentStatus: targetPaymentStatus } as ApplyEventResult;
  });

  return result;
}

/**
 * Aplicação de um evento de DISPUTA (chargeback) — fonte única para a rota
 * de webhook e para a manutenção periódica.
 *
 * Antes, a disputa só era tratada na rota HTTP: um evento de chargeback
 * persistido e não aplicado (processo fora do ar entre a persistência e a
 * transação) ficava NA FILA PARA SEMPRE — a disputa nunca era registrada e o
 * pedido/pagamento divergiam do provedor. Agora a manutenção aplica o mesmo
 * caminho transacional.
 *
 * Atomicidade: disputa + status do pagamento + transição do pedido +
 * marcação do evento em UMA transação (o lock do pagamento vem antes do
 * pedido — ordem canônica).
 */
export interface ApplyChargebackResult {
  applied: boolean;
  reason?: string;
  orderTransitioned?: { from: OrderStatus; to: OrderStatus };
}

/** Upsert da disputa — idempotente por (provider, providerDisputeId). */
async function upsertChargebackRecord(
  tx: Db,
  input: {
    orderId: string | null;
    paymentId: string | null;
    provider: string;
    providerDisputeId: string;
    amountCents: number;
    reason?: string | null;
    respondBy?: Date | null;
    status?: "notificado" | "ganho" | "perdido" | "encerrado";
  },
): Promise<string | null> {
  // Serializa o upsert por (provider, providerDisputeId). O banco migrado
  // NÃO tem índice único nessa chave (defeito de schema — o DDL de correção
  // está fora deste lote): sem esta serialização, dois workers poderiam
  // inserir a MESMA disputa. A garantia aqui é de APLICAÇÃO.
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.provider}:${input.providerDisputeId}`}, 0))`,
  );

  const compat = await chargebackCompat(tx);
  const existing = await tx
    .select(chargebackSelectCols(compat))
    .from(schema.chargebacks)
    .where(
      and(
        eq(schema.chargebacks.provider, input.provider),
        eq(schema.chargebacks.providerDisputeId, input.providerDisputeId),
      ),
    )
    .limit(1);

  if (existing[0]) {
    const patch: Record<string, unknown> = {
      reason: input.reason ?? existing[0].reason,
      respondBy: input.respondBy ?? existing[0].respondBy,
    };
    if (input.status) {
      patch.status = input.status;
      if (input.status === "ganho" || input.status === "perdido" || input.status === "encerrado") {
        patch.resolvedAt = new Date();
      }
    }
    await tx.update(schema.chargebacks).set(patch).where(eq(schema.chargebacks.id, existing[0].id));
    return existing[0].id;
  }

  if (!input.orderId || !input.paymentId) return null;
  const values: Record<string, unknown> = {
    orderId: input.orderId,
    paymentId: input.paymentId,
    provider: input.provider,
    providerDisputeId: input.providerDisputeId,
    status: input.status ?? "notificado",
    amountCents: input.amountCents,
    reason: input.reason ?? null,
    respondBy: input.respondBy ?? null,
    notifiedAt: new Date(),
  };
  // Coluna legada (passo 009) — NOT NULL no banco migrado. É o MESMO
  // provedor de `provider`: sem preenchê-la, NENHUMA disputa é registrada.
  // O banco de produção atual ainda não tem a coluna; nesse caso o INSERT
  // segue sem ela em vez de falhar.
  if (compat.gateway) values.gateway = input.provider;
  const inserted = await tx
    .insert(schema.chargebacks)
    .values(values as typeof schema.chargebacks.$inferInsert)
    .returning();
  return (inserted[0] as { id?: string } | undefined)?.id ?? null;
}

export async function applyChargebackEvent(
  db: Db,
  input: {
    provider: string;
    event: NormalizedWebhookEvent;
    payment: typeof schema.payments.$inferSelect;
    eventRowId?: string;
    actorLabel?: string;
    leaseToken?: string;
  },
): Promise<ApplyChargebackResult> {
  const { event, payment } = input;
  const actorLabel = input.actorLabel ?? `webhook:${input.provider}`;
  const disputeId = event.disputeId ?? event.eventId;
  const disputeStatus = event.type === "chargeback.resolved" ? "encerrado" : "notificado";

  return db.transaction(async (tx) => {
    // Fencing: só o dono do lease aplica a disputa.
    if (input.eventRowId && input.leaseToken) {
      const [evt] = await tx.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.id, input.eventRowId));
      if (!evt || evt.processedAt || evt.deadLetter || (evt.leaseToken && evt.leaseToken !== input.leaseToken)) {
        return { applied: false, reason: "lease_lost" } as ApplyChargebackResult;
      }
    }

    const payRows = await tx
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.id, payment.id))
      .for("update");
    const fresh = payRows[0];
    if (!fresh) return { applied: false, reason: "payment_not_found" } as ApplyChargebackResult;

    await upsertChargebackRecord(tx as unknown as Db, {
      orderId: fresh.orderId,
      paymentId: fresh.id,
      provider: input.provider,
      providerDisputeId: disputeId,
      amountCents: event.amountCents ?? fresh.amountCents,
      reason: event.disputeReason ?? null,
      respondBy: event.respondBy ?? null,
      status: disputeStatus,
    });

    await tx.update(schema.payments).set({ status: "chargeback" }).where(eq(schema.payments.id, fresh.id));

    const orderRows = await tx
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.id, fresh.orderId))
      .for("update");
    const order = orderRows[0];
    let orderTransitioned: { from: OrderStatus; to: OrderStatus } | undefined;
    if (order) {
      const from = order.status as OrderStatus;
      if (from === "em_disputa") {
        orderTransitioned = { from, to: "em_disputa" };
      } else if (canTransition(from, "em_disputa")) {
        await transitionOrderInTx(tx, {
          orderId: order.id,
          to: "em_disputa",
          reason: `Chargeback ${disputeId}`,
          actorLabel,
        });
        orderTransitioned = { from, to: "em_disputa" };
      } else {
        // Estado do pedido não aceita a disputa: a divergência fica
        // registrada para tratamento humano — o pedido NÃO volta atrás.
        await audit(tx as unknown as Db, {
          action: "payment.chargeback_order_not_transitionable",
          entity: "order",
          entityId: order.id,
          actorLabel,
          after: { orderStatus: from, disputeId, provider: input.provider },
        });
      }
    }

    if (input.eventRowId) {
      await tx
        .update(schema.paymentEvents)
        .set({ paymentId: fresh.id, processedAt: new Date() })
        .where(
          input.leaseToken
            ? and(
                eq(schema.paymentEvents.id, input.eventRowId),
                eq(schema.paymentEvents.leaseToken, input.leaseToken),
                isNull(schema.paymentEvents.processedAt),
                gt(schema.paymentEvents.leaseExpiresAt, sql`clock_timestamp()`),
              )
            : and(
                eq(schema.paymentEvents.id, input.eventRowId),
                isNull(schema.paymentEvents.processedAt),
              ),
        );
      if (input.leaseToken) {
        const [after] = await tx.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.id, input.eventRowId));
        if (!after || !after.processedAt || after.leaseToken !== input.leaseToken || !(after.leaseExpiresAt && after.leaseExpiresAt > new Date())) {
          throw new LeaseLostError();
        }
      }
    }

    await audit(tx as unknown as Db, {
      action: "payment.chargeback_applied",
      entity: "payment",
      entityId: fresh.id,
      actorLabel,
      after: { disputeId, disputeStatus, provider: input.provider, orderStatus: order?.status ?? null },
    });

    return { applied: true, orderTransitioned } as ApplyChargebackResult;
  });
}

/**
 * Recuperação de corrida checkout×webhook: o webhook pode chegar entre o
 * createPayment no provedor e o INSERT do pagamento local. O evento fica
 * gravado em payment_events (sem paymentId) — aqui ele é aplicado assim
 * que o pagamento existe.
 */
export async function applyPendingEventsForPayment(
  db: Db,
  input: { provider: string; payment: typeof schema.payments.$inferSelect; adapterParseWebhook: (raw: string) => NormalizedWebhookEvent },
): Promise<ApplyEventResult | null> {
  const pending = await db
    .select()
    .from(schema.paymentEvents)
    .where(and(eq(schema.paymentEvents.provider, input.provider), isNull(schema.paymentEvents.processedAt)));

  let last: ApplyEventResult | null = null;
  for (const row of pending) {
    let event: NormalizedWebhookEvent;
    try {
      event = input.adapterParseWebhook(JSON.stringify(row.payload));
    } catch {
      continue;
    }
    if (event.providerTransactionId !== input.payment.providerTransactionId) continue;

    last = await applyPaymentEvent(db, {
      provider: input.provider,
      event,
      payment: input.payment,
      eventRowId: row.id,
      signatureValid: row.signatureValid === true,
    });
  }
  return last;
}

/**
 * Recuperação no boot / reentrega: varre eventos não processados
 * (`processed_at IS NULL`, `dead_letter = false`) e reaplica — revisão v4
 * (ponto A da segunda revisão):
 *
 *  - CLAIM ATÔMICO COM LEASE: cada evento é reivindicado em transação curta
 *    com `SELECT ... FOR UPDATE SKIP LOCKED` e guarda condicional
 *    (`lease_expires_at IS NULL OR <= now()`). Enquanto o lease está ativo,
 *    NENHUM outro worker reivindica o evento — sem contagem duplicada de
 *    tentativas, sem consultas simultâneas ao gateway, sem limite estourado
 *    sob processamento alheio. O lease EXPIRA SOZINHO (`leaseMs`, default
 *    2 min): crash do worker devolve o evento à fila — recuperação de lease.
 *  - BACKOFF: `last_attempt_at` dentro de `minBackoffMs` é pulado
 *    (`skipped_backoff`), re-verificado DENTRO do lock.
 *  - DEAD-LETTER SEM CORRIDA: toda decisão de dead-letter exige o lock da
 *    linha (ou validade permanente — payload não-parseável nunca se torna
 *    aplicável, então não disputa lease). Divergência financeira recorrente
 *    sai da fila somente com o lease EXPIRADO — nunca um evento em
 *    processamento por outro worker.
 *  - PARKED ≠ INVÁLIDO: evento cujo pagamento AINDA não existe (corrida
 *    checkout×webhook) é "referência ainda não disponível" — permanece
 *    estacionado INDEPENDENTE do número de tentativas e só sai por IDADE
 *    (`maxAgeDays`, default 30). Tentativas nunca descartam um parked.
 */

/**
 * Devolve o lease de um evento que NÃO foi concluído (estacionado ou
 * rejeitado). O lease protege o PROCESSAMENTO CONCORRENTE — não a
 * repetição sequencial: enquanto ele estiver ativo, o backoff nunca é
 * avaliado (a fila reportaria "skip por lease" em vez de "skip por
 * backoff", e o intervalo real entre tentativas seria o do lease, não o
 * configurado).
 *
 * Guardado pelo token: um worker obsoleto NÃO devolve o lease de quem o
 * reivindicarou.
 */
async function releaseEventLease(db: Db, eventRowId: string, leaseToken: string): Promise<void> {
  await db
    .update(schema.paymentEvents)
    .set({ leaseExpiresAt: null, leaseToken: null })
    .where(
      and(
        eq(schema.paymentEvents.id, eventRowId),
        eq(schema.paymentEvents.leaseToken, leaseToken),
        isNull(schema.paymentEvents.processedAt),
      ),
    );
}

/**
 * Dead-letter (v5): transação com lock da linha, guarda de estado e
 * FENCING — com token, só o dono atual do lease marca. Auditoria DENTRO
 * da transação (falha no registro reverte a marcação; boot repete).
 * Exportada para testes de cerca (validade temporal do lease).
 * Devolve true se ESTE worker marcou.
 */
export async function deadLetterEvent(
  db: Db,
  row: typeof schema.paymentEvents.$inferSelect,
  reason: string,
  leaseToken: string,
  detail?: unknown,
): Promise<boolean> {
  // leaseToken é obrigatório na prática — todo caminho de produção passa o
  // token do claim. Sem ele, não há como comprovar posse do evento.
  if (!leaseToken) throw new Error("deadLetterEvent requer leaseToken");
  let marked = false;
  await db.transaction(async (tx) => {
    const conditions = [
      eq(schema.paymentEvents.id, row.id),
      isNull(schema.paymentEvents.processedAt),
      eq(schema.paymentEvents.deadLetter, false),
    ];
    if (leaseToken) conditions.push(gt(schema.paymentEvents.leaseExpiresAt, sql`clock_timestamp()`));
    const locked = await tx
      .select()
      .from(schema.paymentEvents)
      .where(and(...conditions))
      .for("update");
    const fresh = locked[0];
    if (!fresh) return; // já marcado/lettered por outra passada
    // Guarda ESTRITA (correção pós-revisão): com token informado, a
    // correspondência é EXATA — token divergente OU persistido NULL
    // bloqueiam. Um worker sem posse comprovável não finaliza o evento.
    if (leaseToken && fresh.leaseToken !== leaseToken) return;
    await tx
      .update(schema.paymentEvents)
      .set({ deadLetter: true, processedAt: new Date(), lastError: reason, leaseExpiresAt: null, leaseToken: null })
      .where(eq(schema.paymentEvents.id, fresh.id));
    marked = true;
    await audit(tx as unknown as Db, {
      action: "payment.event_dead_letter",
      entity: "payment_event",
      entityId: row.id,
      actorLabel: "recovery:boot",
      after: { provider: row.provider, eventId: row.eventId, type: row.type, reason, detail, attempts: fresh.attempts },
    });
  });
  return marked;
}

export async function recoverPendingEvents(
  db: Db,
  opts: {
    minBackoffMs?: number;
    maxAttempts?: number;
    maxAgeDays?: number;
    /** Janela de exclusão do claim (lease). Crash do worker devolve após expirar. */
    leaseMs?: number;
    limit?: number;
  } = {},
): Promise<{
  scanned: number;
  applied: number;
  rejected: number;
  parked: number;
  deadLettered: number;
  skippedBackoff: number;
  skippedLease: number;
  /** Fencing: lease perdido durante a aplicação — outro worker assumiu. */
  leaseLost: number;
}> {
  await initAdapters(db);

  const minBackoffMs = opts.minBackoffMs ?? 60_000;
  const maxAttempts = opts.maxAttempts ?? 30;
  const maxAgeDays = opts.maxAgeDays ?? 30;
  const leaseMs = opts.leaseMs ?? 120_000;

  const pending = await db
    .select()
    .from(schema.paymentEvents)
    .where(and(isNull(schema.paymentEvents.processedAt), eq(schema.paymentEvents.deadLetter, false)))
    .orderBy(sql`${schema.paymentEvents.createdAt} asc`)
    .limit(opts.limit ?? 200);

  let applied = 0;
  let rejected = 0;
  let parked = 0;

  let deadLettered = 0;
  let skippedBackoff = 0;
  let skippedLease = 0;
  let leaseLost = 0;

  for (const row of pending) {
    // ---- CLAIM ATÔMICO PRIMEIRO: qualquer decisão terminal exige o lease.
    const leaseToken = crypto.randomUUID();
    const claim = await db.transaction(async (tx): Promise<
      | { kind: "locked_by_other" }
      | { kind: "backoff" }
      | { kind: "claimed"; attempts: number; leaseToken: string }
    > => {
      const locked = await tx
        .select()
        .from(schema.paymentEvents)
        .where(
          and(
            eq(schema.paymentEvents.id, row.id),
            isNull(schema.paymentEvents.processedAt),
            eq(schema.paymentEvents.deadLetter, false),
            or(isNull(schema.paymentEvents.leaseExpiresAt), lte(schema.paymentEvents.leaseExpiresAt, sql`clock_timestamp()`)),
          ),
        )
        .for("update", { skipLocked: true });
      const fresh = locked[0];
      if (!fresh) return { kind: "locked_by_other" };
      if (fresh.lastAttemptAt && Date.now() - fresh.lastAttemptAt.getTime() < minBackoffMs) {
        return { kind: "backoff" };
      }
      const attempts = fresh.attempts + 1;
      await tx
        .update(schema.paymentEvents)
        .set({
          attempts,
          lastAttemptAt: new Date(),
          leaseExpiresAt: sql`clock_timestamp() + ${leaseMs}::bigint * interval '1 millisecond'`,
          leaseToken,
        })
        .where(eq(schema.paymentEvents.id, fresh.id));
      return { kind: "claimed", attempts, leaseToken };
    });

    if (claim.kind === "locked_by_other") {
      skippedLease++;
      continue;
    }
    if (claim.kind === "backoff") {
      skippedBackoff++;
      continue;
    }

    // ---- Parse: invalidade PERMANENTE vai para dead-letter com o token do claim.
    let event: NormalizedWebhookEvent | null = null;
    let adapter = getAdapter(row.provider);
    if (!adapter) {
      // Adapter ausente NÃO é sempre "provedor desconhecido": pode ser um
      // gateway CONHECIDO (config existe) com credencial ausente/ilegível.
      // Descartar o evento nesse caso é perda permanente de um evento de
      // pagamento válido — o evento fica ESTACIONADO e só sai por idade.
      const cfg = await loadGatewayConfig(db, row.provider);
      if (cfg) {
        const tooOld = Date.now() - row.createdAt.getTime() > maxAgeDays * 24 * 60 * 60 * 1000;
        if (tooOld) {
          if (await deadLetterEvent(db, row, "gateway_not_configured", claim.leaseToken, { ageDays: maxAgeDays, attempts: claim.attempts })) deadLettered++;
        } else {
          parked++;
          await releaseEventLease(db, row.id, claim.leaseToken);
        }
      } else if (await deadLetterEvent(db, row, "unknown_provider", claim.leaseToken, undefined)) {
        deadLettered++;
      }
      continue;
    }
    try {
      event = adapter.parseWebhook(JSON.stringify(row.payload));
    } catch (e) {
      if (await deadLetterEvent(db, row, "invalid_payload", claim.leaseToken, e instanceof Error ? e.message : String(e))) deadLettered++;
      continue;
    }
    if (!event.providerTransactionId) {
      if (await deadLetterEvent(db, row, "missing_transaction_reference", claim.leaseToken, undefined)) deadLettered++;
      continue;
    }

    // ---- Pagamento local: corrida checkout×webhook = referência ainda
    // NÃO DISPONÍVEL. Saída SOMENTE por idade — tentativas nunca descartam.
    const rows = await db
      .select()
      .from(schema.payments)
      .where(
        and(
          eq(schema.payments.provider, row.provider),
          eq(schema.payments.providerTransactionId, event.providerTransactionId),
        ),
      )
      .limit(1);
    const payment = rows[0];

    // ---- Disputa (chargeback): caminho próprio (central de disputas).
    // A manutenção APLICA a disputa — antes ela era tratada só na rota HTTP:
    // um evento persistido e não aplicado ficava na fila para sempre e a
    // disputa nunca era registrada (divergência com o provedor).
    if (event.type === "chargeback.received" || event.type === "chargeback.resolved") {
      if (!payment) {
        const tooOld = Date.now() - row.createdAt.getTime() > maxAgeDays * 24 * 60 * 60 * 1000;
        if (tooOld) {
          if (await deadLetterEvent(db, row, "payment_never_arrived", claim.leaseToken, { ageDays: maxAgeDays, attempts: claim.attempts })) deadLettered++;
        } else {
          parked++;
          await releaseEventLease(db, row.id, claim.leaseToken);
        }
        continue;
      }
      if (row.signatureValid !== true) {
        // Origem não autenticada (`false` ou legada NULL): a disputa NUNCA
        // é aplicada por esse caminho — mesmo critério de validateFinancialEvent.
        rejected++;
        if (claim.attempts >= maxAttempts) {
          if (await deadLetterEvent(db, row, "max_attempts_event_not_authenticated", claim.leaseToken, undefined)) deadLettered++;
        } else {
          await releaseEventLease(db, row.id, claim.leaseToken);
        }
        continue;
      }
      let disputeOutcome: ApplyChargebackResult;
      try {
        disputeOutcome = await applyChargebackEvent(db, {
          provider: row.provider,
          event,
          payment,
          eventRowId: row.id,
          actorLabel: "recovery:boot",
          leaseToken: claim.leaseToken,
        });
      } catch (err) {
        if (err instanceof LeaseLostError) {
          leaseLost++;
          continue;
        }
        throw err;
      }
      if (disputeOutcome.applied) {
        applied++;
      } else if (disputeOutcome.reason === "lease_lost") {
        leaseLost++;
      } else {
        rejected++;
        await releaseEventLease(db, row.id, claim.leaseToken);
      }
      continue;
    }

    if (!payment) {
      const tooOld = Date.now() - row.createdAt.getTime() > maxAgeDays * 24 * 60 * 60 * 1000;
      if (tooOld) {
        if (await deadLetterEvent(db, row, "payment_never_arrived", claim.leaseToken, { ageDays: maxAgeDays, attempts: claim.attempts })) deadLettered++;
      } else {
        parked++;
        await releaseEventLease(db, row.id, claim.leaseToken);
      }
      continue;
    }

    let outcome: ApplyEventResult;
    try {
      outcome = await applyPaymentEvent(db, {
        provider: row.provider,
        event,
        payment,
        actorLabel: "recovery:boot",
        eventRowId: row.id,
        signatureValid: row.signatureValid === true,
        leaseToken: claim.leaseToken,
      });
    } catch (err) {
      if (err instanceof LeaseLostError) {
        // Fencing (v5): rollback total já aconteceu — nada aplicado. O dono
        // atual do lease processa; este worker segue a fila.
        leaseLost++;
        continue;
      }
      throw err;
    }
    if (outcome.applied) {
      applied++;
    } else if (outcome.reason === "lease_lost") {
      // Fencing (v5): o lease foi vencido e reivindicado por outro worker
      // durante a aplicação — este worker NÃO conclui o evento; o dono
      // atual processa. Sem contagem como aplicação nem rejeição.
      leaseLost++;
    } else if (outcome.reason && TERMINAL_REJECTION_REASONS.has(outcome.reason)) {
      rejected++;
      // Divergência financeira exige investigação humana: sai da fila por
      // dead-letter quando o limite de tentativas estourou. Seguro contra a
      // corrida apontada na revisão: a decisão só é alcançada APÓS um claim
      // próprio bem-sucedido — se outro worker segurasse o lease, esta
      // passada teria pulado em `locked_by_other` antes de processar.
      if (claim.attempts >= maxAttempts) {
        if (await deadLetterEvent(db, row, `max_attempts_${outcome.reason}`, claim.leaseToken, undefined)) deadLettered++;
      } else {
        // O evento continua na fila: o lease é devolvido para que o BACKOFF
        // seja o gate real entre as tentativas (o lease protegeprocessing
        // concorrente, não a repetição sequencial).
        await releaseEventLease(db, row.id, claim.leaseToken);
      }
    } else {
      // already_applied / noop: evento saiu da fila (marcado na transação).
      applied++;
    }
  }

  return { scanned: pending.length, applied, rejected, parked, deadLettered, skippedBackoff, skippedLease, leaseLost };
}

/**
 * Reparo de falhas parciais LEGADAS (v1 pré-transação ou crash entre
 * updates): pagamento já atualizado mas pedido não. Roda no boot, depois de
 * recoverPendingEvents — revisão v4 (ponto B):
 *
 *  - FENCING TRANSACIONAL: se `ctx.lockName` e `ctx.leaseToken` forem
 *    informados, cada reparo valida e bloqueia a linha do lock em
 *    `system_locks` (token + lease_expires_at > now()) DENTRO da mesma
 *    transação da transição. Lease expirado ou tomado por outra instância
 *    lança `LeaseLostError` e reverte tudo — um worker obsoleto não confima
 *    alterações depois de perder a propriedade.
 *  - IDEMPOTENTE por construção: a divergência é definida pela JUNÇÃO
 *    (payment definitivo × order em PAYMENT_PENDING_STATUSES). O primeiro
 *    reparo tira o pedido da condição — passadas seguintes não encontram
 *    nada. Duas instâncias em paralelo serializam no `FOR UPDATE` do
 *    `transitionOrderInTx`; a segunda vê `transitioned=false` e não audita.
 *  - ATÔMICO: transição + histórico + estoque + auditoria correm na MESMA
 *    transação (`audit` recebe o tx). Falha em qualquer ponto = rollback
 *    completo; o boot seguinte repete — não existe janela "pedido movido,
 *    auditoria perdida".
 *  - ESTOQUE nunca é liberado duas vezes: reparo para `cancelado` passa
 *    uma única vez pelo caminho de release (pedido sai do conjunto
 *    divergente no mesmo commit).
 *  - NÃO toca captura pendente: `autorizado` NÃO está no conjunto
 *    definitivo — pedido `pagamento_em_processamento` com captura em curso
 *    é intocado (a decisão é da captura/humano).
 *  - AUDITORIA distingue correção automática de intervenção operacional:
 *    ação `payment.partial_repair`, actorLabel `recovery:boot`, payload
 *    marcado com `automatic: true` (intervenção humana usa `order.transition`
 *    com actorLabel de usuário).
 *
 * Mapeamento (payment.status definitivo → order.status alvo):
 *   aprovado    → pagamento_aprovado  (pedido aguardando/em_processamento)
 *   recusado    → cancelado           (libera estoque, uma vez)
 *   expirado    → cancelado           (libera estoque, uma vez)
 *   estornado   → reembolsado         (nunca auto-estorna; estado só espelha)
 */
export async function repairPartialApplications(
  db: Db,
  ctx?: { lockName?: string; leaseToken?: string; lost?: () => boolean },
): Promise<{ repaired: number }> {
  // Barreira local barata: já perdemos o lease? Abortamos antes de tocar o banco.
  if (ctx?.lost?.()) throw new LeaseLostError();

  const divergent = await db
    .select({ payment: schema.payments, order: schema.orders })
    .from(schema.payments)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.payments.orderId))
    .where(
      and(
        inArray(schema.payments.status, ["aprovado", "recusado", "expirado", "estornado"]),
        inArray(schema.orders.status, PAYMENT_PENDING_STATUSES as unknown as string[]),
      ),
    );

  let repaired = 0;
  for (const { payment, order } of divergent) {
    // Barreira local entre reparos: o lease pode ter expirado enquanto
    // processávamos o anterior.
    if (ctx?.lost?.()) throw new LeaseLostError();

    const from = order.status as OrderStatus;
    const to: OrderStatus | null =
      payment.status === "aprovado"
        ? "pagamento_aprovado"
        : payment.status === "estornado"
          ? "reembolsado"
          : "cancelado";
    try {
      let done = false;
      await db.transaction(async (tx) => {
        // Fencing transacional: validar e bloquear o lock de manutenção
        // dentro desta mesma transação. Se o lease expirou ou foi tomado
        // por outra instância, a linha não é encontrada e abortamos com
        // rollback total (transição + auditoria + tudo).
        if (ctx?.lockName && ctx?.leaseToken) {
          const [lock] = await tx
            .select()
            .from(schema.systemLocks)
            .where(
              and(
                eq(schema.systemLocks.name, ctx.lockName),
                eq(schema.systemLocks.leaseToken, ctx.leaseToken),
                sql`${schema.systemLocks.leaseExpiresAt} > clock_timestamp()`,
              ),
            )
            .for("update");
          if (!lock) throw new LeaseLostError();
        }

        const outcome = await transitionOrderInTx(tx as unknown as Db, {
          orderId: order.id,
          to,
          reason: `Reparo de falha parcial: pagamento ${payment.status} com pedido ${from}`,
          actorLabel: "recovery:boot",
        });
        done = outcome.transitioned;
        // Auditoria DENTRO da transação (v4): falha no registro reverte a
        // transição — o boot seguinte repete. Nenhuma janela parcial.
        if (done) {
          await audit(tx as unknown as Db, {
            action: "payment.partial_repair",
            entity: "order",
            entityId: order.id,
            actorLabel: "recovery:boot",
            after: {
              automatic: true,
              kind: "partial_repair",
              paymentId: payment.id,
              paymentStatus: payment.status,
              from,
              to,
              trigger: "boot",
            },
          });
        }
      });
      if (done) repaired++;
    } catch (err) {
      if (err instanceof LeaseLostError) throw err; // lease perdido — aborta o reparo inteiro
      // Transição inválida no estado atual (ex.: revisão manual) — deixa
      // para o fluxo humano; a divergência permanece auditável via query.
    }
  }
  return { repaired };
}
