// language: TS, file: apps/api/src/services/shipping/melhor-envio-webhook.ts, target: Fastify 5
/**
 * Aplica eventos de webhook do Melhor Envio ao estado local.
 *
 * Regras:
 * - Idempotente por (provider, event_id). O event_id é o sha256 do corpo
 *   bruto — o provedor não envia id de evento. Reentrega do MESMO corpo é
 *   descartada; corpo diferente gera evento novo.
 * - Toda a aplicação (evento + etiqueta + pedido) acontece numa única
 *   transação. Crash no meio = nada aplicado; o reprocesso do mesmo evento
 *   refaz tudo de forma consistente.
 * - Evento sem etiqueta local NÃO é descartado: fica com processed_at NULL
 *   (reason shipment_not_found) para inspeção/reconciliação manual.
 * - order.delivered move o pedido enviado → entregue pelo mesmo caminho
 *   transacional do painel (transitionOrderInTx), com aviso ao cliente.
 */
import { and, eq, sql } from "drizzle-orm";
import { config } from "../../config.js";
import type { Db } from "../../db/index.js";
import { schema } from "../../db/index.js";
import {
  isCustomerDeliveryOverdue,
  isCustomerDeliveryProblemStatus,
  notifyCustomerDeliveryDelayed,
  notifyCustomerDeliveryProblem,
} from "../customer-notifications.js";
import { transitionOrderInTx } from "../orders.js";
import {
  MELHOR_ENVIO_PROVIDER,
  mapMelhorEnvioEvent,
  melhorEnvioEventId,
  parseMelhorEnvioWebhook,
  type MelhorEnvioWebhook,
} from "./melhor-envio.js";

export interface ApplyResult {
  ok: true;
  duplicate?: boolean;
  applied?: boolean;
  /** shipment_not_found | invalid_transition | applied */
  reason?: string;
}

export interface TrackingUpdateInput {
  /** Status cru do provedor ("posted", "delivered", "order.posted", …). */
  rawStatus: string | null;
  trackingCode?: string | null;
  trackingUrl?: string | null;
  postedAt?: Date | null;
  deliveredAt?: Date | null;
  source: "webhook" | "sync";
}

/**
 * Núcleo compartilhado entre o webhook e a sincronização manual/periódica.
 * Atualiza a etiqueta, registra a timeline (webhook sempre registra; sync só
 * quando algo mudou) e move o pedido enviado→entregue na entrega.
 * Deve rodar DENTRO de uma transação do chamador.
 */
export async function applyTrackingUpdate(
  tx: Db,
  shipment: typeof schema.shipments.$inferSelect,
  update: TrackingUpdateInput,
): Promise<{ changed: boolean }> {
  const raw = (update.rawStatus ?? "").trim().toLowerCase();
  const eventKey = raw.startsWith("order.") ? raw : raw ? `order.${raw}` : "";
  const mapped = mapMelhorEnvioEvent(eventKey || "order.unknown");
  const now = new Date();
  const changed =
    (raw !== "" && raw !== (shipment.externalStatus ?? "")) ||
    Boolean(update.trackingCode && update.trackingCode !== shipment.trackingCode);
  const isPosted = eventKey === "order.posted";
  const isDelivered = eventKey === "order.delivered";

  await tx
    .update(schema.shipments)
    .set({
      externalStatus: raw || shipment.externalStatus,
      trackingCode: update.trackingCode ?? shipment.trackingCode,
      trackingUrl: update.trackingUrl ?? shipment.trackingUrl,
      // Preserva a 1ª postagem: regravar "agora" a cada sync ainda-em-trânsito
      // zerava shippedAt e tornava o prazo (dashboard/atraso RAS-03) inalcançável.
      shippedAt: shipment.shippedAt ?? (isPosted ? (update.postedAt ?? now) : null),
      deliveredAt: isDelivered ? (update.deliveredAt ?? now) : shipment.deliveredAt,
      lastSyncedAt: now,
    })
    .where(eq(schema.shipments.id, shipment.id));

  if (update.source === "webhook" || changed) {
    await tx.insert(schema.shippingEvents).values({
      shipmentId: shipment.id,
      status: mapped.status,
      description: mapped.description,
    });
  }

  // RAS-03: exceção/problema da transportadora e atraso alertam o cliente no
  // MESMO tx desta aplicação (webhook ou sync — núcleo compartilhado). Só
  // pedido ainda "enviado"; o pedido NÃO muda de status por causa disto.
  // - Problema: só na MUDANÇA de status (changed) — reentrega do mesmo evento
  //   não repete; o dedup interno (kind+pedido+evento) cobre o resto.
  // - Atraso: avaliado em toda passada (webhook ou sync), inclusive sem
  //   mudança de status — é o sync de 15 min que enxerga o prazo estourar;
  //   sem job novo. A 1ª passada avisa, as seguintes são no-op (dedup).
  // Exceção avisada nesta passada suprime o aviso de atraso (um e-mail basta).
  if (!isDelivered) {
    const trackingCode = update.trackingCode ?? shipment.trackingCode;
    let problemAlerted = false;
    let orderRow: { id: string; number: string; customerId: string; status: string; totalCents: number } | undefined;
    const loadEnviadoOrder = async () => {
      if (!orderRow) {
        const [row] = await tx
          .select({
            id: schema.orders.id,
            number: schema.orders.number,
            customerId: schema.orders.customerId,
            status: schema.orders.status,
            totalCents: schema.orders.totalCents,
          })
          .from(schema.orders)
          .where(eq(schema.orders.id, shipment.orderId))
          .limit(1);
        orderRow = row;
      }
      return orderRow?.status === "enviado" ? orderRow : undefined;
    };

    if (changed && isCustomerDeliveryProblemStatus(mapped.status)) {
      const order = await loadEnviadoOrder();
      if (order) {
        problemAlerted =
          (await notifyCustomerDeliveryProblem(tx as unknown as Db, config, {
            order,
            toStatus: order.status,
            shipment: { carrier: shipment.carrier, trackingCode },
            shipmentEvent: { status: mapped.status, description: mapped.description },
          })) === true;
      }
    }

    if (!problemAlerted) {
      const effectiveShippedAt = shipment.shippedAt ?? (isPosted ? (update.postedAt ?? now) : null);
      if (isCustomerDeliveryOverdue({ shippedAt: effectiveShippedAt, estimatedDays: shipment.estimatedDays, deliveredAt: shipment.deliveredAt }, now)) {
        const order = await loadEnviadoOrder();
        if (order) {
          await notifyCustomerDeliveryDelayed(tx as unknown as Db, config, {
            order,
            toStatus: order.status,
            shipment: { carrier: shipment.carrier, trackingCode },
          });
        }
      }
    }
  }

  if (isDelivered) {
    // Pedido só sai de enviado→entregue; qualquer outro estado é mantido
    // (ex.: dispute em andamento) e o evento fica registrado na timeline.
    try {
      await transitionOrderInTx(tx as unknown as Db, {
        orderId: shipment.orderId,
        to: "entregue",
        reason:
          update.source === "webhook"
            ? "Entrega confirmada pela transportadora (webhook Melhor Envio)"
            : "Entrega confirmada pela transportadora (sincronização)",
        actorLabel: update.source === "webhook" ? "webhook:melhor-envio" : "sync:melhor-envio",
      });
    } catch {
      // Transição inválida: a linha do tempo da etiqueta fica registrada mesmo assim.
    }
  }
  return { changed };
}

export async function applyMelhorEnvioWebhook(
  db: Db,
  rawBody: string,
  parsed?: MelhorEnvioWebhook,
): Promise<ApplyResult> {
  const event = parsed ?? parseMelhorEnvioWebhook(rawBody);
  const eventId = melhorEnvioEventId(rawBody);

  return db.transaction(async (tx) => {
    // Serializa entregas concorrentes do mesmo evento (webhook duplicado em
    // paralelo, retry do provedor + reconciliação manual).
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${MELHOR_ENVIO_PROVIDER}:${eventId}`}, 0))`,
    );

    const [existing] = await tx
      .select()
      .from(schema.shippingWebhookEvents)
      .where(
        and(
          eq(schema.shippingWebhookEvents.provider, MELHOR_ENVIO_PROVIDER),
          eq(schema.shippingWebhookEvents.eventId, eventId),
        ),
      )
      .limit(1);

    let eventRowId: string;
    if (existing) {
      if (existing.processedAt) {
        return { ok: true, duplicate: true, applied: true };
      }
      eventRowId = existing.id;
    } else {
      const [inserted] = await tx
        .insert(schema.shippingWebhookEvents)
        .values({
          provider: MELHOR_ENVIO_PROVIDER,
          eventId,
          type: event.event,
          payload: event.raw as never,
          signatureValid: true,
        })
        .returning();
      eventRowId = inserted!.id;
    }

    const [shipment] = await tx
      .select()
      .from(schema.shipments)
      .where(
        and(
          eq(schema.shipments.provider, MELHOR_ENVIO_PROVIDER),
          eq(schema.shipments.providerOrderId, event.data.id),
        ),
      )
      .limit(1);

    if (!shipment) {
      await tx
        .update(schema.shippingWebhookEvents)
        .set({ attempts: sql`${schema.shippingWebhookEvents.attempts} + 1`, lastError: "shipment_not_found" })
        .where(eq(schema.shippingWebhookEvents.id, eventRowId));
      return { ok: true, applied: false, reason: "shipment_not_found" };
    }

    const postedAt = event.data.postedAt ? new Date(event.data.postedAt) : null;
    const deliveredAt = event.data.deliveredAt ? new Date(event.data.deliveredAt) : null;

    await applyTrackingUpdate(tx as unknown as Db, shipment, {
      rawStatus: event.data.status ?? event.event,
      trackingCode: event.data.tracking,
      trackingUrl: event.data.trackingUrl,
      postedAt,
      deliveredAt,
      source: "webhook",
    });

    const now = new Date();
    await tx
      .update(schema.shippingWebhookEvents)
      .set({ processedAt: now, attempts: sql`${schema.shippingWebhookEvents.attempts} + 1` })
      .where(eq(schema.shippingWebhookEvents.id, eventRowId));

    return { ok: true, applied: true };
  });
}
