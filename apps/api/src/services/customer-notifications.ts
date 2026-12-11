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
import { eq } from "drizzle-orm";
import { orderStatusLabel } from "@airsoft/shared";
import { outboxNotify, type NotifSeverity } from "./outbox.js";
import { mailConfigured, MailSendError, MailNotConfiguredError } from "./password-reset.js";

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

  await outboxNotify(db, {
    kind: alert.kind,
    title: alert.title,
    body: alert.body,
    severity: alert.severity,
  });

  try {
    const customer = await db.select().from(schema.customers).where(eq(schema.customers.id, input.order.customerId)).limit(1);
    const row = customer[0];
    if (!row?.email) return;
    if (!mailConfigured(config)) return; // sem chave no ambiente → apenas registro no outbox
    await sendCustomerAlertEmail(config, { to: row.email, name: row.name, subject: alert.title, text: alert.body });
  } catch (err) {
    // E-mail é secundário: falha vira log, nunca derruba o fluxo operacional.
    console.error(`[customer-alert] falha ao enviar alerta ${alert.kind}:`, err);
  }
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
