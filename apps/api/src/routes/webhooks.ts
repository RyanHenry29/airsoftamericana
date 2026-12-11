// language: TS, file: apps/api/src/routes/webhooks.ts, target: Fastify 5
import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";
import { initAdapters } from "../services/payments/index.js";
import { getAdapter, listAdapters, headerValue, type NormalizedWebhookEvent, type PaymentAdapter } from "../services/payments/types.js";
import { applyPaymentEvent, applyChargebackEvent } from "../services/payments/webhook-events.js";
import { audit } from "../lib/audit.js";
import { applyMelhorEnvioWebhook } from "../services/shipping/melhor-envio-webhook.js";
import { MELHOR_ENVIO_EVENTS, melhorEnvioWebhookSecretFromEnv, parseMelhorEnvioWebhook, verifyMelhorEnvioSignature } from "../services/shipping/melhor-envio.js";
import { authRateLimit, type AuthRateLimitRule } from "../middleware/authRateLimit.js";

// Aplicação de eventos vive em services/payments/webhook-events.ts — única
// fonte que transforma resultado financeiro em estado (AUD-15). A rota só
// valida assinatura, persiste o evento bruto (processed_at NULL) e delega a
// aplicação; o evento é marcado como processado DENTRO da transação de
// aplicação — nunca antes. Reentrega duplicada reaplica pendentes.

/** Detecta unique/duplicate percorrendo a cadeia de `cause` do drizzle. */
function isUniqueViolation(e: unknown): boolean {
  const chain: string[] = [];
  let cur: unknown = e;
  while (cur instanceof Error) {
    chain.push(cur.message);
    cur = (cur as { cause?: unknown }).cause;
  }
  return chain.some((m) => /unique|duplicate/i.test(m));
}

/**
 * Compara o conteúdo NORMALIZADO de dois eventos — independente da ordem
 * das chaves do JSON bruto. O `event_id` identifica o evento: o mesmo id
 * com conteúdo diferente é uma divergência (reenvio adulterado, bug do
 * provedor ou replay), nunca um evento novo.
 */
function sameEventContent(a: NormalizedWebhookEvent, b: NormalizedWebhookEvent): boolean {
  return (
    a.type === b.type &&
    (a.providerTransactionId ?? null) === (b.providerTransactionId ?? null) &&
    (a.amountCents ?? null) === (b.amountCents ?? null) &&
    (a.currency ?? "").toUpperCase() === (b.currency ?? "").toUpperCase() &&
    (a.externalReference ?? null) === (b.externalReference ?? null) &&
    (a.accountId ?? null) === (b.accountId ?? null) &&
    (a.disputeId ?? null) === (b.disputeId ?? null)
  );
}

/** Reinterpreta o payload PERSISTIDO do evento (fonte da verdade do id). */
function parseStoredEvent(adapter: PaymentAdapter, payload: unknown): NormalizedWebhookEvent | null {
  try {
    return adapter.parseWebhook(JSON.stringify(payload ?? {}));
  } catch {
    return null;
  }
}

// Limite leve por IP: protege contra flood/abuso sem atrapalhar retries legítimos do provedor.
const webhookRateLimitRule: AuthRateLimitRule = {
  scope: "webhook.ingest",
  max: 120,
  windowMs: 60_000,
  blockMs: 60_000,
  message: "Muitas notificações em pouco tempo. Tente novamente em instantes.",
};

export async function registerWebhookRoutes(app: FastifyInstance, db: Db) {
  // Melhor Envio (transportadora): assinatura HMAC-SHA256 do corpo bruto no
  // header X-ME-Signature, com o SECRET DO APLICATIVO. Sem o secret configurado
  // a rota recusa tudo (falha fechada) — nunca aceita evento sem verificação.
  app.post("/api/webhooks/melhor-envio", { bodyLimit: 256 * 1024, preHandler: authRateLimit(webhookRateLimitRule) }, async (request, reply) => {
    const rawBody =
      (request as FastifyRequest & { rawBody?: string }).rawBody ??
      (typeof request.body === "string" ? request.body : JSON.stringify(request.body ?? {}));
    const signature = headerValue(
      request.headers as Record<string, string | string[] | undefined>,
      "x-me-signature",
    );

    // Ping de teste do painel ("Novo Webhook" valida a URL antes de salvar):
    // requisição SEM assinatura que não é um evento real conhecido → 200 sem
    // efeito nenhum (o payload de teste do provedor varia de formato).
    // Evento real sem assinatura continua fail-closed (401 abaixo).
    if (!signature) {
      const trimmed = rawBody.trim();
      let isTestPing = trimmed === "" || trimmed === "{}" || trimmed === "null";
      if (!isTestPing) {
        try {
          const peek = JSON.parse(trimmed) as { event?: unknown };
          const ev = String(peek?.event ?? "").trim().toLowerCase();
          isTestPing = ev === "" || !(MELHOR_ENVIO_EVENTS as readonly string[]).includes(ev);
        } catch {
          isTestPing = false;
        }
      }
      if (isTestPing) {
        request.log.info("melhor-envio webhook: ping de teste do painel aceito (sem efeito)");
        return reply.send({ received: true, test: true });
      }
    }

    const secret = melhorEnvioWebhookSecretFromEnv();
    if (!secret) {
      request.log.error("webhook melhor-envio recebido mas MELHOR_ENVIO_WEBHOOK_SECRET/CLIENT_SECRET não configurado");
      reply.status(503);
      return reply.send({ error: { code: "webhook_not_configured", message: "Webhook não configurado" } });
    }
    if (!verifyMelhorEnvioSignature(secret, rawBody, signature)) {
      request.log.warn("melhor-envio webhook: assinatura inválida");
      reply.status(401);
      return reply.send({ error: { code: "invalid_signature", message: "Assinatura inválida" } });
    }
    let parsed;
    try {
      parsed = parseMelhorEnvioWebhook(rawBody);
    } catch (e) {
      // Assinatura válida mas fora do formato de evento real: é o ping de
      // teste do painel (JSON válido, evento desconhecido/sem data.id) →
      // 200 sem efeito. Evento real malformado e JSON quebrado seguem 400
      // (o provedor retenta por 15min×5 — correção nossa no intervalo).
      let isTestShape = false;
      try {
        const peek = JSON.parse(rawBody) as { event?: unknown };
        const ev = String(peek?.event ?? "").trim().toLowerCase();
        isTestShape = !(MELHOR_ENVIO_EVENTS as readonly string[]).includes(ev);
      } catch {
        isTestShape = false;
      }
      if (isTestShape) {
        request.log.info("melhor-envio webhook: payload de teste aceito (sem efeito)");
        return reply.send({ received: true, test: true });
      }
      request.log.warn({ err: e }, "melhor-envio webhook: payload inválido");
      reply.status(400);
      return reply.send({ error: { code: "invalid_payload", message: "Payload inválido" } });
    }
    const result = await applyMelhorEnvioWebhook(db, rawBody, parsed);
    return reply.send(result);
  });

  app.post("/api/webhooks/:provider", { bodyLimit: 256 * 1024, preHandler: authRateLimit(webhookRateLimitRule) }, async (request, reply) => {
    const { provider } = request.params as { provider: string };
    await initAdapters(db);
    const adapter = getAdapter(provider);
    if (!adapter) {
      reply.status(404);
      return reply.send({ error: { code: "unknown_provider", message: "Provedor desconhecido" } });
    }

    // Corpo CRU: a assinatura do provedor é calculada sobre os bytes
    // originais. Re-serializar o JSON (o que acontecia antes) muda os bytes e
    // NUNCA conferiria — a notificação legítima é rejeitada com 401.
    const rawBody =
      (request as FastifyRequest & { rawBody?: string }).rawBody ?? JSON.stringify(request.body ?? {});
    const signature = headerValue(
      request.headers as Record<string, string | string[] | undefined>,
      adapter.signatureHeader,
    );
    const signatureValid = adapter.verifyWebhookSignature(rawBody, signature, {
      headers: request.headers as Record<string, string | string[] | undefined>,
      query: (request.query ?? {}) as Record<string, string | string[] | undefined>,
    });

    if (!signatureValid) {
      request.log.warn({ provider }, "webhook signature invalid");
      reply.status(401);
      return reply.send({ error: { code: "invalid_signature", message: "Assinatura inválida" } });
    }

    let event: NormalizedWebhookEvent;
    try {
      event = adapter.parseWebhook(rawBody);
    } catch (e) {
      request.log.warn({ err: e, provider }, "webhook parse failed");
      reply.status(400);
      return reply.send({ error: { code: "invalid_payload", message: "Payload inválido" } });
    }

    // ---- Persistência do evento bruto: processed_at NULL até a aplicação
    // efetiva marcar (dentro da transação). Crash após o insert = evento
    // pendente; reentrega ou boot reaplicam.
    //
    // IDEMPOTÊNCIA POR event_id — o banco migrado NÃO tem índice único em
    // (provider, event_id) (defeito de schema: o DDL de correção está fora
    // deste lote). A garantia é de APLICAÇÃO: lock de advisory transacional
    // por chave + select antes do insert (serializa entregas paralelas). O
    // catch de unique violation continua valendo para quando o índice existir.
    let eventRowId: string;
    let duplicateEvent = false;
    let existingEvent: typeof schema.paymentEvents.$inferSelect | undefined;
    try {
      const persisted = await db.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${provider}:${event.eventId}`}, 0))`,
        );
        const [existing] = await tx
          .select()
          .from(schema.paymentEvents)
          .where(and(eq(schema.paymentEvents.provider, provider), eq(schema.paymentEvents.eventId, event.eventId)))
          .limit(1);
        if (existing) return { row: existing, inserted: false };
        const [inserted] = await tx
          .insert(schema.paymentEvents)
          .values({
            provider,
            eventId: event.eventId,
            type: event.type,
            payload: event.raw as never,
            signatureValid: true,
            processedAt: null,
          })
          .returning();
        return { row: inserted!, inserted: true };
      });
      eventRowId = persisted.row.id;
      duplicateEvent = !persisted.inserted;
      existingEvent = persisted.inserted ? undefined : persisted.row;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      // ---- Índice único existe (schema novo): o insert conflitou — lê a
      // linha vencedora e segue como reentrega.
      const [existing] = await db
        .select()
        .from(schema.paymentEvents)
        .where(and(eq(schema.paymentEvents.provider, provider), eq(schema.paymentEvents.eventId, event.eventId)))
        .limit(1);
      if (!existing) return reply.send({ ok: true, duplicate: true });
      duplicateEvent = true;
      existingEvent = existing;
      eventRowId = existing.id;
    }

    if (duplicateEvent) {
      const existing = existingEvent!;
      // ---- Reentrega duplicada: se o registro anterior ficou pendente
      // (falha parcial / duas instâncias), reaplica; se processado, no-op.
      if (existing.processedAt) {
        return reply.send({ ok: true, duplicate: true, processedAt: existing.processedAt.toISOString() });
      }
      // Reentrega com a MESMA linha pendente: a fonte da verdade é o payload
      // PERSISTIDO — o `event_id` identifica o evento e o conteúdo não muda.
      // Aplicar o corpo novo permitiria que um reenvio com o mesmo id
      // alterasse o resultado financeiro (o estado local passaria a divergir
      // do evento gravado — que é o que a manutenção aplicaria depois).
      const stored = parseStoredEvent(adapter, existing.payload);
      if (!stored) {
        request.log.warn({ provider, eventId: event.eventId }, "webhook redelivery: payload persistido não parseia — evento fica na fila");
        return reply.send({ ok: true, duplicate: true, processed: false, reason: "stored_payload_unparsable" });
      }
      if (!sameEventContent(stored, event)) {
        await audit(db, {
          action: "payment.event_duplicate_divergent",
          entity: "payment_event",
          entityId: existing.id,
          actorLabel: `webhook:${provider}`,
          after: {
            provider,
            eventId: event.eventId,
            stored: { type: stored.type, providerTransactionId: stored.providerTransactionId, amountCents: stored.amountCents },
            received: { type: event.type, providerTransactionId: event.providerTransactionId, amountCents: event.amountCents },
          },
        });
        request.log.warn({ provider, eventId: event.eventId }, "webhook redelivery com payload divergente — aplica o payload persistido");
      }
      event = stored;
      request.log.info({ provider, eventId: event.eventId }, "webhook redelivery of unprocessed event — reapplying");
    }

    // Localiza pagamento pelo providerTransactionId.
    let payment: typeof schema.payments.$inferSelect | undefined;
    if (event.providerTransactionId) {
      const rows = await db
        .select()
        .from(schema.payments)
        .where(
          and(
            eq(schema.payments.provider, provider),
            eq(schema.payments.providerTransactionId, event.providerTransactionId),
          ),
        )
        .limit(1);
      payment = rows[0];
    }

    if (!payment) {
      // Evento sem pagamento localizado — FICA pendente em payment_events:
      // se for corrida checkout×webhook (cobrança criada, INSERT local ainda
      // não commitou), o checkout recupera via applyPendingEventsForPayment;
      // senão, o boot recupera (recoverPendingEvents). Confirma recebimento.
      request.log.info({ provider, eventId: event.eventId }, "webhook event without local payment — parked");
      return reply.send({
        ok: true,
        processed: false,
        reason: "payment_not_found",
        ...(duplicateEvent ? { duplicate: true } : {}),
      });
    }

    // Chargeback: upsert + status do pagamento + transição do pedido +
    // marcação do evento em UMA transação — MESMO caminho usado pela
    // manutenção periódica (services/payments/webhook-events.ts).
    if (event.type === "chargeback.received" || event.type === "chargeback.resolved") {
      const outcome = await applyChargebackEvent(db, {
        provider,
        event,
        payment,
        eventRowId,
        actorLabel: `webhook:${provider}`,
      });
      return reply.send({
        ok: true,
        processed: outcome.orderTransitioned ? "chargeback" : "chargeback_recorded",
        ...(outcome.reason ? { reason: outcome.reason } : {}),
      });
    }

    // Resultado financeiro → estado local. Atomicidade (pagamento + pedido +
    // histórico + estoque + processed_at) vive em applyPaymentEvent.
    // signatureValid: true — a rota só chega aqui com assinatura verificada (401 antes).
    const outcome = await applyPaymentEvent(db, {
      provider,
      event,
      payment,
      actorLabel: `webhook:${provider}`,
      eventRowId,
      signatureValid: true,
    });

    return reply.send({
      ok: true,
      processed: outcome.applied,
      eventId: event.eventId,
      type: event.type,
      ...(duplicateEvent ? { duplicate: true } : {}),
      ...(outcome.reason ? { reason: outcome.reason } : {}),
      ...(outcome.latePayment ? { latePayment: true, decision: "refund_required" } : {}),
    });
  });

  // Health/probe for webhook endpoint
  app.get("/api/webhooks", { preHandler: authRateLimit(webhookRateLimitRule) }, async (_req, reply) => {
    await initAdapters(db);
    return reply.send({ ok: true, providers: listAdapters().map((a) => a.provider) });
  });
}
