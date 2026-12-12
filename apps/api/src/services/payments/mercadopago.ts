// language: TS, file: apps/api/src/services/payments/mercadopago.ts, target: Mercado Pago API v1
/**
 * Adapter Mercado Pago.
 *
 * PROTOCOLO DE ASSINATURA (doc oficial "Assinatura de notificações"):
 * o header `x-signature` traz `ts=<unix>,v1=<hmac-hex>`. O `v1` é o
 * HMAC-SHA256 do MANIFESTO — e o manifesto NÃO é o corpo:
 *
 *   id:{data.id};request-id:{x-request-id};ts:{ts};
 *
 * onde `data.id` é o parâmetro `data.id` da query string da notificação
 * (em minúsculas), `x-request-id` é o header da requisição e `ts` é o
 * timestamp do próprio `x-signature`. O segredo é o SEGREDO DO WEBHOOK da
 * conta — não o access token.
 *
 * O header `x-hash` traz o sha256 do corpo cru: quando presente, também é
 * conferido (o corpo é o que o manifesto NÃO cobre).
 *
 * O corpo cru importa: re-serializar o JSON quebra qualquer digest. A rota
 * entrega os bytes originais.
 */
import crypto from "node:crypto";
import type { PaymentMethod } from "@airsoft/shared";
import {
  headerValue,
  queryValue,
  timingSafeEqualHex,
  type CaptureResult,
  type CreatePaymentInput,
  type CreatePaymentResult,
  type NormalizedWebhookEvent,
  type PaymentAdapter,
  type QueryPaymentResult,
  type RefundResult,
  type WebhookSignatureContext,
} from "./types.js";

const API = "https://api.mercadopago.com";

/**
 * Status do pagamento (campo `data.status`) → evento normalizado.
 *
 * Allowlist FECHADA: status fora da lista é erro de parse (a rota responde
 * 400 e o evento NÃO é aplicado). Antes, qualquer notificação que não fosse
 * `payment`/`chargeback` virava `payment.approved` — recusa, expiração e
 * cancelamento do provedor aprovavam o pedido.
 */
const PAYMENT_STATUS_EVENT: Record<string, NormalizedWebhookEvent["type"]> = {
  approved: "payment.approved",
  rejected: "payment.recused",
  cancelled: "payment.expired",
  voided: "payment.expired",
  refunded: "payment.refunded",
  charged_back: "payment.refunded",
  authorized: "payment.pending",
  in_process: "payment.pending",
  pending: "payment.pending",
};

export class MercadoPagoAdapter implements PaymentAdapter {
  readonly provider = "mercadopago";
  readonly signatureHeader = "x-signature";

  constructor(
    private readonly accessToken: string,
    /** Segredo do webhook da conta — obrigatório para validar assinatura. */
    private readonly webhookSecret: string = "",
  ) {}

  isConfigured(): boolean {
    return Boolean(this.accessToken);
  }

  /** O webhook do MP não traz o id da conta do estabelecimento de forma estável. */
  readonly webhookEchoesAccountId = false;

  /** MP cobre Pix, boleto e cartão. */
  supportsMethod(_method: PaymentMethod): boolean {
    return true;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "Content-Type": "application/json",
        "X-Idempotency-Key": crypto.randomUUID(),
      },
      body: body ? JSON.stringify(body) : undefined,
      // Timeout explícito (mesmo padrão do adapter genérico): provedor
      // travado não pode pendurar checkout/webhook até o limite da plataforma.
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as T;
    if (!res.ok) {
      throw new Error(`Mercado Pago ${res.status}: ${JSON.stringify(json)}`);
    }
    return json;
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    if (input.method === "pix") {
      const data = await this.request<{
        id: string;
        point_of_interaction?: { transaction_data?: { qr_code?: string; qr_code_base64?: string } };
        date_of_expiration?: string;
      }>("POST", "/v1/payments", {
        transaction_amount: input.amountCents / 100,
        payment_method_id: "pix",
        payer: { email: input.customer.email, identification: input.customer.cpf ? { type: "CPF", number: input.customer.cpf } : undefined },
        external_reference: input.orderId,
      });
      if (!data.id) throw new Error("Mercado Pago: resposta sem identificador da transação (id ausente).");
      return {
        providerTransactionId: String(data.id),
        status: "pendente",
        payload: data.point_of_interaction?.transaction_data?.qr_code_base64 ?? data.point_of_interaction?.transaction_data?.qr_code,
        expiresAt: data.date_of_expiration ? new Date(data.date_of_expiration) : new Date(Date.now() + 30 * 60 * 1000),
      };
    }
    if (input.method === "boleto") {
      const data = await this.request<{ id: string; transaction_details?: { external_resource_url?: string }; date_of_expiration?: string }>(
        "POST",
        "/v1/payments",
        {
          transaction_amount: input.amountCents / 100,
          payment_method_id: "bolbradesco",
          payer: { email: input.customer.email },
          external_reference: input.orderId,
        },
      );
      if (!data.id) throw new Error("Mercado Pago: resposta sem identificador da transação (id ausente).");
      return {
        providerTransactionId: String(data.id),
        status: "pendente",
        payload: data.transaction_details?.external_resource_url,
        expiresAt: data.date_of_expiration ? new Date(data.date_of_expiration) : undefined,
      };
    }
    if (!input.cardToken) {
      // Sem token de cartão não há como autorizar: o provedor rejeitaria a
      // requisição. Falhar aqui é melhor que mandar `token: undefined`.
      throw new Error("Mercado Pago: cartão exige token (tokenização no frontend).");
    }
    const data = await this.request<{ id: string; status: string }>("POST", "/v1/payments", {
      transaction_amount: input.amountCents / 100,
      token: input.cardToken,
      installments: input.installments ?? 1,
      payment_method_id: "visa",
      payer: {
        email: input.customer.email,
        identification: input.customer.cpf ? { type: "CPF", number: input.customer.cpf } : undefined,
      },
      external_reference: input.orderId,
    });
    if (!data.id) throw new Error("Mercado Pago: resposta sem identificador da transação (id ausente).");
    const status =
      data.status === "approved"
        ? "aprovado"
        : data.status === "rejected"
          ? "recusado"
          : "autorizado";
    return { providerTransactionId: String(data.id), status };
  }

  async capture(tx: string, amountCents: number): Promise<CaptureResult> {
    const data = await this.request<{ status?: string }>("PUT", `/v1/payments/${tx}/capture`, {
      amount: amountCents / 100,
    });
    // "aprovado" SÓ com confirmação explícita do provedor.
    const status = String(data.status ?? "").toLowerCase();
    if (status === "approved") return { status: "aprovado", amountCents };
    if (status === "failed") return { status: "recusado", amountCents };
    // in_process / vazio / desconhecido: inconclusivo — NUNCA "aprovado".
    return { status: "pendente", amountCents };
  }

  async refund(tx: string, amountCents: number): Promise<RefundResult> {
    const data = await this.request<{ id: string; status?: string }>("POST", `/v1/payments/${tx}/refunds`, {
      amount: amountCents / 100,
    });
    const status = String(data.status ?? "").toLowerCase();
    if (status === "approved" || status === "refunded") {
      return { providerRefundId: String(data.id), status: "estornado" };
    }
    return { providerRefundId: String(data.id), status: "recusado" };
  }

  /**
   * Consulta o pagamento no provedor — fonte da verdade usada por
   * webhook-events.ts (evento pending, valor ausente, contradição de
   * status). Sem isto, webhook MP sem valor nunca aprova
   * (gateway_query_unavailable) e evento pending nunca resolve.
   * Não-encontrado LANÇA (contrato de PaymentAdapter.queryPayment):
   * o `request` já traduz HTTP não-2xx em exceção com o status.
   */
  async queryPayment(providerTransactionId: string): Promise<QueryPaymentResult> {
    const data = await this.request<{
      status?: string;
      transaction_amount?: number;
      currency_id?: string;
    }>("GET", `/v1/payments/${providerTransactionId}`);
    const status = String(data.status ?? "").toLowerCase();
    const mapped: QueryPaymentResult["status"] =
      status === "approved"
        ? "aprovado"
        : status === "rejected"
          ? "recusado"
          : status === "cancelled" || status === "voided"
            ? "expirado"
            : status === "refunded" || status === "charged_back"
              ? "estornado"
              : status === "authorized"
                ? "autorizado"
                : "pendente";
    return {
      status: mapped,
      amountCents:
        typeof data.transaction_amount === "number" ? Math.round(data.transaction_amount * 100) : undefined,
      currency: data.currency_id ? String(data.currency_id).toUpperCase() : undefined,
      raw: data,
    };
  }

  verifyWebhookSignature(
    rawBody: string,
    signature: string | undefined,
    context?: WebhookSignatureContext,
  ): boolean {
    if (!signature) return false;
    // Sem segredo de webhook configurado, NENHUMA notificação é autêntica.
    // Falhar fechado aqui é o que impede um webhook forjado de aprovar pedido.
    if (!this.webhookSecret) return false;

    const parts = new Map<string, string>();
    for (const segment of signature.split(",")) {
      const idx = segment.indexOf("=");
      if (idx <= 0) continue;
      parts.set(segment.slice(0, idx).trim(), segment.slice(idx + 1).trim());
    }
    const ts = parts.get("ts");
    const v1 = parts.get("v1");
    if (!ts || !v1) return false;

    const requestId = headerValue(context?.headers, "x-request-id");
    const dataId = queryValue(context?.query, "data.id");
    if (!requestId || !dataId) return false;

    const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`;
    const expected = crypto.createHmac("sha256", this.webhookSecret).update(manifest).digest("hex");
    if (!timingSafeEqualHex(expected, v1)) return false;

    // x-hash (opcional no provedor): sha256 do corpo cru.
    const bodyHash = headerValue(context?.headers, "x-hash");
    if (bodyHash) {
      const expectedHash = crypto.createHash("sha256").update(rawBody).digest("hex");
      if (!timingSafeEqualHex(expectedHash, bodyHash)) return false;
    }
    return true;
  }

  parseWebhook(rawBody: string): NormalizedWebhookEvent {
    const body = JSON.parse(rawBody) as {
      id?: string | number;
      type?: string;
      action?: string;
      data?: {
        id?: string | number;
        status?: string;
        transaction_amount?: number;
        currency_id?: string;
        external_reference?: string;
      };
    };
    const type = String(body.type ?? "").toLowerCase();
    const data = body.data ?? {};
    const id = String(data.id ?? body.id ?? "");
    // Sem id, o eventId ("mp:payment:") colidiria com o de todo evento
    // seguinte na idempotência — recusar em vez de estacionar errado.
    if (!id) throw new Error("Notificação Mercado Pago sem identificador do pagamento (data.id/id).");

    if (type === "chargeback" || type === "dispute") {
      return {
        eventId: `mp:cb:${id}`,
        type: "chargeback.received",
        disputeId: id,
        raw: body,
      };
    }

    if (type !== "payment") {
      throw new Error(`Notificação Mercado Pago não suportada: type=${type || "(vazio)"}`);
    }

    const status = String(data.status ?? "").toLowerCase();
    const mapped = PAYMENT_STATUS_EVENT[status];
    if (!mapped) {
      throw new Error(`Status de pagamento Mercado Pago desconhecido: ${status || "(vazio)"}`);
    }

    return {
      eventId: `mp:payment:${id}`,
      type: mapped,
      providerTransactionId: id,
      // Valor em reais no provedor → centavos (arredondado: 123.45*100 = 12344.999…)
      amountCents:
        typeof data.transaction_amount === "number"
          ? Math.round(data.transaction_amount * 100)
          : undefined,
      currency: data.currency_id ? String(data.currency_id).toUpperCase() : undefined,
      externalReference: data.external_reference ? String(data.external_reference) : undefined,
      raw: body,
    };
  }
}
