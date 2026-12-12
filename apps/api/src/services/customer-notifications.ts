// language: TS, file: apps/api/src/services/customer-notifications.ts, target: Fastify 5
/**
 * Avisos ao cliente por mudança de estado do pedido (Fase 6 da auditoria).
 *
 * Cada transição válida que entra num status de alerta grava uma entrada no
 * outbox (`notifications`) com kind/título/body — a mesma fonte usada pelos
 * eventos de segurança — e dispara o e-mail transacional (Resend). O WhatsApp
 * fica para depois (opt-in + teto de custo), como definido no roadmap.
 *
 * A falha de e-mail NÃO derruba a transição: o pedido já mudou de estado (fonte
 * de verdade no banco) e o alerta fica registrado para reconciliação/consulta.
 */
import type { Config } from "../config.js";
import { schema } from "../db/index.js";
import { and, eq, like } from "drizzle-orm";
import { orderStatusLabel } from "@airsoft/shared";
import { outboxNotify, type NotifSeverity } from "./outbox.js";
import { mailConfigured, MailSendError, MailNotConfiguredError } from "./password-reset.js";

/**
 * Status de evento de TRANSPORTE que significam problema na entrega (RAS-03).
 * Cobre o vocabulário local já usado pelo painel (`routes/index.ts`,
 * `dashboard.ts`: exception/problema/failed/delivery_exception) e os statuses
 * mapeados dos eventos Melhor Envio de exceção (melhor-envio.ts EVENT_MAP:
 * order.undelivered→nao_entregue, order.paused→pausada, order.suspended→suspensa).
 * "saiu para entrega"/postada/entregue NÃO entram: sem alerta novo.
 */
export const CUSTOMER_DELIVERY_PROBLEM_STATUSES: readonly string[] = [
  "nao_entregue",
  "pausada",
  "suspensa",
  "exception",
  "problema",
  "failed",
  "delivery_exception",
];

export function isCustomerDeliveryProblemStatus(status: string | null | undefined): boolean {
  return !!status && CUSTOMER_DELIVERY_PROBLEM_STATUSES.includes(status.trim().toLowerCase());
}

/**
 * Prazo estourado sem entrega — mesmo predicado do cartão "Entrega atrasada"
 * do painel (dashboard.ts / routes/index.ts): postado, com prazo estimado,
 * shippedAt + estimatedDays < agora e ainda não entregue.
 */
export function isCustomerDeliveryOverdue(
  shipment: { shippedAt: Date | string | null; estimatedDays: number | null; deliveredAt: Date | string | null },
  now: Date = new Date(),
): boolean {
  if (!shipment.shippedAt || shipment.estimatedDays == null || shipment.deliveredAt) return false;
  const deadline = new Date(shipment.shippedAt).getTime() + shipment.estimatedDays * 86_400_000;
  return Number.isFinite(deadline) && deadline < now.getTime();
}

/** Statuses que geram alerto ao cliente. Qualquer outro → sem e-mail. */
export const CUSTOMER_ALERT_STATUSES: readonly string[] = [
  "aguardando_pagamento",
  "pagamento_aprovado",
  "separacao",
  "enviado",
  "entregue",
  "cancelado",
  "reembolsado",
  "em_disputa",
  "chargeback_recebido",
];

export interface CustomerAlertInput {
  order: {
    id: string;
    number: string;
    customerId: string;
    status: string;
    totalCents: number;
  };
  toStatus: string;
  reason?: string | null;
  shipment?: { carrier: string; trackingCode: string | null } | null;
  /** Evento de transporte que originou o alerta (exceção/problema na entrega). */
  shipmentEvent?: { status: string; description?: string | null } | null;
}

export interface CustomerAlert {
  kind: string;
  title: string;
  body: string;
  severity: NotifSeverity;
}

function trackingLine(input: CustomerAlertInput): string {
  const carrier = input.shipment?.carrier;
  const code = input.shipment?.trackingCode;
  if (carrier && code) return ` Transportadora: ${carrier}. Código: ${code}.`;
  if (carrier) return ` Transportadora: ${carrier}.`;
  return "";
}

export function buildCustomerAlert(input: CustomerAlertInput): CustomerAlert | null {
  switch (input.toStatus) {
    case "aguardando_pagamento":
      return {
        kind: "order.recebido",
        title: "Pedido recebido",
        severity: "info",
        body: `Recebemos o pedido ${input.order.number}. O pagamento ainda está pendente — assim que ele for confirmado, avisamos por aqui.`,
      };
    case "pagamento_aprovado":
      return {
        kind: "order.pagamento_aprovado",
        title: orderStatusLabel("pagamento_aprovado"),
        severity: "info",
        body: `O pagamento do pedido ${input.order.number} foi aprovado. Estamos preparando a separação dos itens.`,
      };
    case "separacao":
      return {
        kind: "order.separacao",
        title: orderStatusLabel("separacao"),
        severity: "info",
        body: `Seu pedido ${input.order.number} entrou no preparo interno (separação). Em breve te avisamos sobre a postagem.`,
      };
    case "enviado":
      return {
        kind: "order.enviado",
        title: orderStatusLabel("enviado"),
        severity: "info",
        body: `Seu pedido ${input.order.number} foi postado${trackingLine(input)}. Acompanhe pelo código de rastreio.`,
      };
    case "entregue":
      return {
        kind: "order.entregue",
        title: orderStatusLabel("entregue"),
        severity: "info",
        body: `Seu pedido ${input.order.number} foi entregue. Obrigado pela compra — volta sempre!`,
      };
    case "cancelado":
      return {
        kind: "order.cancelado",
        title: orderStatusLabel("cancelado"),
        severity: "warning",
        body: `Seu pedido ${input.order.number} foi cancelado${input.reason ? ` (${input.reason})` : ""}. O estoque foi liberado.`,
      };
    case "reembolsado":
      return {
        kind: "order.reembolsado",
        title: orderStatusLabel("reembolsado"),
        severity: "warning",
        body: `Seu pedido ${input.order.number} teve o pagamento estornado.`,
      };
    case "em_disputa":
    case "chargeback_recebido":
      return {
        kind: "order.disputa",
        title: orderStatusLabel(input.toStatus),
        severity: "critical",
        body: `Atualização sobre o seu pedido ${input.order.number} (${input.toStatus.replace(/_/g, " ")})${input.reason ? `: ${input.reason}` : ""}.`,
      };
    default:
      return null;
  }
}

/**
 * Alerta de exceção/problema registrado pela transportadora (RAS-03). O
 * status do PEDIDO não muda ("enviado") — quem muda é o transporte, por isso
 * este alerta não passa por CUSTOMER_ALERT_STATUSES/buildCustomerAlert.
 */
/** Fragmento legível do evento embutido no body — também é a chave de dedup. */
function deliveryProblemDetail(event: { status: string; description?: string | null }): string {
  return event.description?.trim() || event.status.replace(/_/g, " ");
}

export function buildCustomerDeliveryProblemAlert(input: CustomerAlertInput): CustomerAlert | null {
  const event = input.shipmentEvent;
  if (!event || !isCustomerDeliveryProblemStatus(event.status)) return null;
  const detail = ` (${deliveryProblemDetail(event)})`;
  return {
    kind: "order.entrega_problema",
    title: "Problema na entrega",
    severity: "warning",
    body: `Houve um problema na entrega do pedido ${input.order.number}${detail}.${trackingLine(input)} Estamos acompanhando junto à transportadora e te avisamos sobre a próxima tentativa/atualização.`,
  };
}

/** Alerta de prazo estimado estourado sem entrega (RAS-03). */
export function buildCustomerDeliveryDelayedAlert(input: CustomerAlertInput): CustomerAlert {
  return {
    kind: "order.entrega_atrasada",
    title: "Entrega atrasada",
    severity: "warning",
    body: `A entrega do pedido ${input.order.number} está atrasada em relação ao prazo estimado.${trackingLine(input)} Estamos verificando o andamento com a transportadora e te avisamos assim que houver novidade.`,
  };
}

/**
 * Grava o alerta no outbox e envia o e-mail ao cliente. Chamado DENTRO da
 * transação de transição (mesmo tx do lock FOR UPDATE) para que o alerta e o
 * estado concorrem ou se revertam juntos.
 */
export async function notifyCustomerOrderStatus(
  db: any,
  config: Config,
  input: CustomerAlertInput,
): Promise<void> {
  const alert = buildCustomerAlert(input);
  if (!alert) return;
  await sendCustomerAlert(db, config, alert, input.order.customerId);
}

/** Escapa curingas do LIKE para buscar o número do pedido literalmente no body. */
function likeLiteral(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

/**
 * Idempotência dos alertas de transporte: `notifications` não tem FK para o
 * pedido (schema.ts:843), então a chave é (kind + número do pedido no body +
 * status do evento, quando houver). Varredura periódica e reentrega de
 * webhook com corpo diferente reencontram o alerta já gravado e não repetem
 * nem outbox nem e-mail. Consulta dentro do tx do chamador.
 */
async function customerAlertAlreadySent(db: any, kind: string, orderNumber: string, eventStatus?: string): Promise<boolean> {
  const conditions = [
    eq(schema.notifications.kind, kind),
    like(schema.notifications.body, `%${likeLiteral(orderNumber)}%`),
  ];
  if (eventStatus) conditions.push(like(schema.notifications.body, `%${likeLiteral(eventStatus)}%`));
  const rows = await db.select({ id: schema.notifications.id }).from(schema.notifications).where(and(...conditions)).limit(1);
  return rows.length > 0;
}

/**
 * Núcleo único de envio: grava no outbox (mesmo tx do chamador) e dispara o
 * e-mail transacional best-effort. Devolve se o alerta foi gravado.
 * `dedupEventStatus`: quando presente, repetir o mesmo (kind, pedido, status
 * do evento) vira no-op — coerente com a idempotência por evento do webhook.
 */
async function sendCustomerAlert(
  db: any,
  config: Config,
  alert: CustomerAlert,
  customerId: string,
  dedup?: { orderNumber: string; eventStatus?: string },
): Promise<boolean> {
  if (dedup && (await customerAlertAlreadySent(db, alert.kind, dedup.orderNumber, dedup.eventStatus))) return false;

  await outboxNotify(db, {
    kind: alert.kind,
    title: alert.title,
    body: alert.body,
    severity: alert.severity,
  });

  try {
    const customer = await db.select().from(schema.customers).where(eq(schema.customers.id, customerId)).limit(1);
    const row = customer[0];
    if (!row?.email) return true;
    if (!mailConfigured(config)) return true; // sem chave no ambiente → apenas registro no outbox
    await sendCustomerAlertEmail(config, { to: row.email, name: row.name, subject: alert.title, text: alert.body });
  } catch (err) {
    // E-mail é secundário: falha vira log, nunca derruba o fluxo operacional.
    console.error(`[customer-alert] falha ao enviar alerta ${alert.kind}:`, err);
  }
  return true;
}

/**
 * Alerta o cliente quando a transportadora registra exceção/problema na
 * entrega (RAS-03). Chamado dentro da tx que aplica o evento de transporte:
 * evento e alerta confirmam ou revertem juntos; reentrega do mesmo evento
 * não repete (dedup por pedido+status, além do gate de mudança do chamador).
 * Retorna null quando o evento não é problema; false quando já alertado.
 */
export async function notifyCustomerDeliveryProblem(
  db: any,
  config: Config,
  input: CustomerAlertInput,
): Promise<boolean | null> {
  const alert = buildCustomerDeliveryProblemAlert(input);
  if (!alert) return null;
  return sendCustomerAlert(db, config, alert, input.order.customerId, {
    orderNumber: input.order.number,
    eventStatus: deliveryProblemDetail(input.shipmentEvent!),
  });
}

/**
 * Alerta o cliente quando o prazo estimado estoura sem entrega (RAS-03).
 * Pensado para ser chamado do sync existente (webhook perde, sync cobre):
 * a cada passada só o PRIMEIRO aviso sai — as seguintes são no-op via dedup.
 * Retorna false quando o atraso já foi avisado.
 */
export async function notifyCustomerDeliveryDelayed(
  db: any,
  config: Config,
  input: CustomerAlertInput,
): Promise<boolean> {
  const alert = buildCustomerDeliveryDelayedAlert(input);
  return sendCustomerAlert(db, config, alert, input.order.customerId, { orderNumber: input.order.number });
}

/**
 * Envia o e-mail transacional (Resend) para o cliente. Lança MailSendError em
 * falha — o chamador trata como best effort.
 */
export async function sendCustomerAlertEmail(
  config: Config,
  input: { to: string; name: string; subject: string; text: string; linkLine?: string },
): Promise<void> {
  const key = config.RESEND_API_KEY?.trim();
  if (!key) throw new MailNotConfiguredError();
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: config.MAIL_FROM,
      to: [input.to],
      subject: input.subject,
      text: `Olá, ${input.name}.\n\n${input.text}\n\n${input.linkLine ?? `Acompanhe seu pedido em ${config.STORE_URL.replace(/\/+$/, "")}/rastreamento (número do pedido + e-mail)`}.\n\nAirsoft Americana`,
    }),
  });
  if (!res.ok) throw new Error(`Falha ao enviar e-mail de alerta: ${res.status}`);
}
