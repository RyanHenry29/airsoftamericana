// language: TS, file: apps/api/src/services/payments/pagbank.ts, target: PagBank API (Orders)
/**
 * Adapter PagBank.
 *
 * PROTOCOLO DE ASSINATURA (doc oficial "Confirmar autenticidade da
 * notificação"): o header `x-authenticity-token` traz o SHA-256 (hexadecimal)
 * de `{token}-{payload}` — o token da conta e o payload cru, separados por
 * hífen. NÃO é HMAC e NÃO é hex do HMAC: o código anterior re-hex-codificava
 * o header e comparava com um HMAC, o que nunca conferia — toda notificação
 * legítima era rejeitada com 401.
 *
 * O payload precisa ser o CRU: qualquer reformatação (espaço, ordem das
 * chaves) muda o hash. Daí o body cru na rota.
 *
 * STATUS DA TRANSAÇÃO (doc de webhooks): PAID (concluída), AUTHORIZED
 * (autorizada), IN_ANALYSIS (análise de risco), DECLINED (rejeitada),
 * CANCELED (cancelada sem finalização), WAITING (boleto aguardando).
 *
 * Eventos pós-transacionais (chargeback, disponibilidade) chegam em OUTRO
 * formato — `notificationCode=...&notificationType=...` (form-urlencoded) — e
 * exigem consulta à API de notificações para saber o desfecho. Sem essa
 * consulta (não há credencial de notificação configurada), o evento é
 * RECUSADO em vez de aprovado por dedução.
 */
import {
  timingSafeEqualHex,
  type CaptureResult,
  type CreatePaymentInput,
  type CreatePaymentResult,
  type NormalizedWebhookEvent,
  type PaymentAdapter,
  type QueryPaymentResult,
  type RefundResult,
} from "./types.js";
import crypto from "node:crypto";
import type { PaymentMethod } from "@airsoft/shared";

const API = "https://api.pagseguro.com";

/** Status transacional da PagBank → evento normalizado (allowlist fechada). */
const CHARGE_STATUS_EVENT: Record<string, NormalizedWebhookEvent["type"]> = {
  PAID: "payment.approved",
  AUTHORIZED: "payment.pending",
  IN_ANALYSIS: "payment.pending",
  WAITING: "payment.pending",
  DECLINED: "payment.recused",
  CANCELED: "payment.expired",
};

export class PagBankAdapter implements PaymentAdapter {
  readonly provider = "pagbank";
  readonly signatureHeader = "x-authenticity-token";
  constructor(private readonly apiKey: string) {}

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  /** A PagBank não ecoa o id da conta do estabelecimento no webhook. */
  readonly webhookEchoesAccountId = false;

  /** PagBank cobre Pix, boleto e cartão. */
  supportsMethod(_method: PaymentMethod): boolean {
    return true;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      // Timeout explícito (mesmo padrão do adapter genérico): provedor
      // travado não pode pendurar checkout/webhook até o limite da plataforma.
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as T;
    if (!res.ok) throw new Error(`PagBank ${res.status}: ${JSON.stringify(json)}`);
    return json;
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const customer = {
      name: input.customer.name,
      email: input.customer.email,
      // tax_id é OBRIGATÓRIO na API de Pedidos — sem ele a requisição é
      // recusada pelo provedor.
      ...(input.customer.cpf ? { tax_id: input.customer.cpf } : {}),
    };
    const items = [
      {
        reference_id: input.orderId,
        name: `Pedido ${input.orderId}`,
        quantity: 1,
        // Campo CORRETO é `unit_amount` (o payload antigo usava `amount`, que
        // a API ignora — e `quantity` multiplica o valor).
        unit_amount: input.amountCents,
      },
    ];

    if (input.method === "pix") {
      const data = await this.request<{ id: string; qr_codes?: { id: string; content?: string }[] }>(
        "POST",
        `/orders/`,
        {
          customer,
          items,
          reference_id: input.orderId,
          charges: [{ amount: { value: input.amountCents, currency: "BRL" }, payment_method: { type: "PIX" } }],
        },
      );
      if (!data.id) throw new Error("PagBank: resposta sem identificador da transação (id ausente).");
      return {
        providerTransactionId: data.id,
        status: "pendente",
        payload: data.qr_codes?.[0]?.content,
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      };
    }
    if (input.method === "boleto") {
      const data = await this.request<{ id: string }>("POST", `/orders/`, {
        customer,
        items,
        reference_id: input.orderId,
        charges: [{ amount: { value: input.amountCents, currency: "BRL" }, payment_method: { type: "BOLETO" } }],
      });
      if (!data.id) throw new Error("PagBank: resposta sem identificador da transação (id ausente).");
      return { providerTransactionId: data.id, status: "pendente" };
    }

    if (!input.cardToken) {
      throw new Error("PagBank: cartão exige token (tokenização no frontend).");
    }
    const data = await this.request<{ id: string }>("POST", `/orders/`, {
      customer,
      items,
      reference_id: input.orderId,
      charges: [
        {
          amount: { value: input.amountCents, currency: "BRL" },
          payment_method: {
            type: "CREDIT_CARD",
            installments: input.installments ?? 1,
            // Cartão tokenizado: o número/CVV nunca chegam ao backend.
            card: { card_token: input.cardToken },
          },
        },
      ],
    });
    if (!data.id) throw new Error("PagBank: resposta sem identificador da transação (id ausente).");
    return { providerTransactionId: data.id, status: "autorizado" };
  }

  async capture(tx: string, amountCents: number): Promise<CaptureResult> {
    const data = await this.request<{
      status?: string;
      charges?: { status?: string }[];
    }>("POST", `/orders/${tx}/capture`, { amount: { value: amountCents, currency: "BRL" } });
    // A resposta traz o status da COBRANÇA (`charges[0].status`). "aprovado"
    // SÓ com PAID explícito.
    const status = String(data.charges?.[0]?.status ?? data.status ?? "").toUpperCase();
    if (status === "PAID") return { status: "aprovado", amountCents };
    if (status === "AUTHORIZED") return { status: "autorizado", amountCents };
    if (status === "DECLINED") return { status: "recusado", amountCents };
    if (status === "CANCELED") return { status: "recusado", amountCents };
    // IN_ANALYSIS / WAITING / desconhecido: inconclusivo.
    return { status: "pendente", amountCents };
  }

  async refund(tx: string, amountCents: number): Promise<RefundResult> {
    const data = await this.request<{ id: string; status?: string }>("POST", `/orders/${tx}/refunds`, {
      amount: { value: amountCents, currency: "BRL" },
    });
    const status = String(data.status ?? "").toUpperCase();
    if (status === "PAID" || status === "REFUNDED" || status === "CANCELED") {
      return { providerRefundId: String(data.id), status: "estornado" };
    }
    return { providerRefundId: String(data.id), status: "recusado" };
  }

  /**
   * Consulta o pedido no provedor — fonte da verdade usada por
   * webhook-events.ts (evento pending, valor ausente, contradição de
   * status). Mesma forma da resposta de captura/criação: o status vale é
   * o da COBRANÇA (`charges[0].status`). Não-encontrado LANÇA (contrato
   * de PaymentAdapter.queryPayment) via `request`.
   */
  async queryPayment(providerTransactionId: string): Promise<QueryPaymentResult> {
    const data = await this.request<{
      id?: string;
      amount?: { summary?: { total?: number } };
      charges?: { id?: string; status?: string; amount?: { value?: number; currency?: string } }[];
    }>("GET", `/orders/${providerTransactionId}`);
    const charge = Array.isArray(data.charges) && data.charges.length > 0 ? data.charges[0] : undefined;
    const status = String(charge?.status ?? "").toUpperCase();
    const mapped: QueryPaymentResult["status"] =
      status === "PAID"
        ? "aprovado"
        : status === "AUTHORIZED"
          ? "autorizado"
          : status === "DECLINED"
            ? "recusado"
            : status === "CANCELED"
              ? "expirado"
              : "pendente";
    const amountCents =
      typeof charge?.amount?.value === "number"
        ? charge.amount.value
        : typeof data.amount?.summary?.total === "number"
          ? data.amount.summary.total
          : undefined;
    return {
      status: mapped,
      amountCents,
      currency: charge?.amount?.currency ? String(charge.amount.currency).toUpperCase() : "BRL",
      raw: data,
    };
  }

  verifyWebhookSignature(rawBody: string, signature: string | undefined): boolean {
    if (!signature) return false;
    // SHA-256 de `{token}-{payload}` — o token da conta e o payload cru.
    const expected = crypto
      .createHash("sha256")
      .update(`${this.apiKey}-${rawBody}`, "utf8")
      .digest("hex");
    const received = signature.trim().replace(/^sha256=/i, "");
    return timingSafeEqualHex(expected, received);
  }

  parseWebhook(rawBody: string): NormalizedWebhookEvent {
    const trimmed = rawBody.trim();
    if (!trimmed.startsWith("{")) {
      // Evento pós-transacional (form-urlencoded): exige consulta à API de
      // notificações para determinar o desfecho. Recusado, nunca presumido.
      throw new Error(
        "PagBank: notificação fora do formato JSON (evento pós-transacional exige consulta à API de notificações).",
      );
    }
    const body = JSON.parse(trimmed) as {
      id?: string;
      reference_id?: string;
      status?: string;
      charges?: { id?: string; status?: string; amount?: { value?: number; currency?: string } }[];
      amount?: { value?: number; currency?: string; summary?: { total?: number } };
    };

    const charge = Array.isArray(body.charges) && body.charges.length > 0 ? body.charges[0] : undefined;
    if (!charge) {
      throw new Error(
        "PagBank: notificação no formato de COBRANÇA (id CHAR_*) — o provedor deve notificar o PEDIDO (id ORDE_*).",
      );
    }

    const status = String(charge.status ?? "").toUpperCase();
    const mapped = CHARGE_STATUS_EVENT[status];
    if (!mapped) {
      throw new Error(`Status de cobrança PagBank desconhecido: ${status || "(vazio)"}`);
    }

    const amountCents =
      typeof charge.amount?.value === "number"
        ? charge.amount.value
        : typeof body.amount?.summary?.total === "number"
          ? body.amount.summary.total
          : undefined;

    // Sem id do pedido nem da cobrança, o eventId ("pg:") colidiria com o
    // de todo evento seguinte na idempotência — recusar em vez disso.
    const orderId = body.id ? String(body.id) : charge.id ? String(charge.id) : "";
    if (!orderId) throw new Error("PagBank: notificação sem identificador do pedido/cobrança (id).");

    return {
      eventId: `pg:${orderId}`,
      type: mapped,
      // O id do PEDIDO é o que o checkout grava como providerTransactionId.
      providerTransactionId: orderId,
      amountCents,
      currency: charge.amount?.currency ? String(charge.amount.currency).toUpperCase() : "BRL",
      externalReference: body.reference_id ? String(body.reference_id) : undefined,
      raw: body,
    };
  }
}
