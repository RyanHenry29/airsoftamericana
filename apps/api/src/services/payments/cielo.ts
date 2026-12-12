// language: TS, file: apps/api/src/services/payments/cielo.ts, target: Cielo API 3.0 (sales)
/**
 * Adapter Cielo.
 *
 * PROTOCOLO DE NOTIFICAÇÃO (doc "Notificação enviada"): a Cielo não assina o
 * corpo — ela autentica a notificação por HEADERS ESTÁTICOS configurados no
 * portal (`x-cielo-merchant-id` / `x-cielo-merchant-key`) e manda um corpo
 * mínimo:
 *
 *   { "PaymentId": "xxxx", "ChangeType": 2 }
 *
 * `ChangeType` NÃO é o status do pagamento — é o TIPO da mudança:
 *   1 = houve alteração de status (CONSULTAR a transação)
 *   2 = recorrência criada        3 = status do antifraude mudou
 *   4 = status do pagamento recorrente
 *   5 = estorno negado             6 = boleto pago a menor
 *   7 = notificação de chargeback  8 = alerta de fraude
 *   25 = cancelada/estornada parcialmente
 *
 * O status real vive na transação (`GET /3.0/sales/{PaymentId}`). Por isso a
 * notificação de status (ChangeType 1) vira evento `payment.pending`: o
 * pipeline consulta o gateway e só então decide. Descobrir o status por
 * dedução seria inventar resultado financeiro.
 *
 * STATUS DA TRANSAÇÃO: o campo `Status` tem semântica diferente entre a API
 * 3.0 e o Gateway novo — o código identifica o ESQUEMA pelo formato da
 * resposta (`Payment.Status` = Gateway; `Status` no topo = API 3.0) e aplica
 * a tabela correspondente. Código fora das tabelas = inconclusivo, nunca
 * "aprovado".
 */
import {
  headerValue,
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
import type { PaymentMethod } from "@airsoft/shared";

const API_SANDBOX = "https://apisandbox.cieloecommerce.cielo.com.br";
const API_PRODUCTION = "https://api.cieloecommerce.cielo.com.br";

type CieloOutcome = "aprovado" | "recusado" | "autorizado" | "pendente" | "expirado" | "estornado";

/** API 3.0 (`/3.0/sales`): Status no topo da resposta. */
const V3_STATUS: Record<number, CieloOutcome> = {
  0: "pendente", // não finalizado
  1: "autorizado", // autorizado (falta capturar)
  2: "autorizado", // autorizado (análise concluída)
  3: "recusado", // não autorizado (rejeitada pelo emissor)
  4: "aprovado", // transação concluída
  5: "recusado", // cancelada pelo provedor
  6: "pendente", // concluída mas pendente de confirmação
  7: "pendente", // concluída mas não confirmada
  8: "recusado", // negado na análise de risco
  9: "pendente", // em análise (retentativa)
  10: "pendente", // cancelada por timeout (sem confirmação)
  11: "pendente", // em análise (falha no processamento)
  12: "pendente", // não confirmada (timeout)
  13: "pendente", // não confirmada (falha)
};

/** Gateway novo: `Payment.Status`. */
const GATEWAY_STATUS: Record<number, CieloOutcome> = {
  0: "pendente", // NotFinished
  1: "autorizado", // Authorized
  2: "aprovado", // PaymentConfirmed
  3: "recusado", // Denied
  10: "expirado", // Voided
  11: "estornado", // Refunded
  12: "pendente", // Pending
  13: "recusado", // Aborted
  20: "pendente", // Scheduled
};

type CieloPayload = {
  Status?: number;
  PaymentId?: string;
  Amount?: number;
  Payment?: { Status?: number; Amount?: number };
  MerchantOrderId?: string;
};

/** Esquema + código de status do payload — a forma da resposta decide a tabela. */
function cieloStatus(payload: CieloPayload): { outcome: CieloOutcome; code: number } | null {
  const gateway = payload.Payment?.Status;
  if (typeof gateway === "number") {
    return { outcome: GATEWAY_STATUS[gateway] ?? "pendente", code: gateway };
  }
  const v3 = payload.Status;
  if (typeof v3 === "number") {
    return { outcome: V3_STATUS[v3] ?? "pendente", code: v3 };
  }
  return null;
}

/** ChangeType → evento normalizado. `1` = consultá-la (pending). */
const CHANGE_TYPE_EVENT: Record<number, NormalizedWebhookEvent["type"]> = {
  1: "payment.pending",
  5: "chargeback.resolved",
  6: "payment.pending",
  7: "chargeback.received",
  25: "payment.refunded",
};

export class CieloAdapter implements PaymentAdapter {
  readonly provider = "cielo";
  readonly signatureHeader = "x-cielo-merchant-id";
  private readonly api: string;

  constructor(
    private readonly merchantId: string,
    private readonly merchantKey: string,
    /** AUD-02: endpoint é decisão de configuração, nunca hardcoded. */
    env: "sandbox" | "production" = "sandbox",
  ) {
    this.api = env === "production" ? API_PRODUCTION : API_SANDBOX;
  }

  isConfigured(): boolean {
    return Boolean(this.merchantId && this.merchantKey);
  }

  /** A Cielo não ecoa o id da conta do estabelecimento no webhook. */
  readonly webhookEchoesAccountId = false;

  /** A API 3.0 de vendas cobre CARTÃO. Pix e boleto têm produtos próprios. */
  supportsMethod(method: PaymentMethod): boolean {
    return method === "cartao";
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.api}${path}`, {
      method,
      headers: {
        MerchantId: this.merchantId,
        MerchantKey: this.merchantKey,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      // Timeout explícito (mesmo padrão do adapter genérico): provedor
      // travado não pode pendurar checkout/webhook até o limite da plataforma.
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as T;
    if (!res.ok) throw new Error(`Cielo ${res.status}: ${JSON.stringify(json)}`);
    return json;
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    if (input.method !== "cartao") {
      throw new Error(
        `Cielo: o meio "${input.method}" exige produto próprio da Cielo (Pix/boleto) — configure outro provedor para este meio.`,
      );
    }
    if (!input.cardToken) {
      throw new Error("Cielo: cartão exige token (tokenização no frontend).");
    }
    const data = await this.request<CieloPayload>("POST", "/3.0/sales", {
      MerchantOrderId: input.orderId,
      Customer: {
        Name: input.customer.name,
        Identity: input.customer.cpf ?? "",
        Email: input.customer.email,
      },
      Payment: {
        Type: "CreditCard",
        Amount: input.amountCents,
        // Provider "Simulate" é o modo de homologação — em produção seria
        // uma transação que NUNCA existe. O provedor real é a Cielo.
        Provider: "Cielo",
        Installments: input.installments ?? 1,
        Capture: false,
        CreditCard: {
          CardToken: input.cardToken,
          Holder: input.customer.name,
        },
      },
    });
    if (!data.PaymentId) {
      throw new Error("Cielo: resposta sem identificador da transação (PaymentId ausente).");
    }
    const status = cieloStatus(data);
    const outcome = status?.outcome ?? "pendente";
    const created: CreatePaymentResult = {
      providerTransactionId: String(data.PaymentId),
      status: outcome === "aprovado" ? "aprovado" : outcome === "recusado" ? "recusado" : "autorizado",
    };
    return created;
  }

  async capture(tx: string, amountCents: number): Promise<CaptureResult> {
    const data = await this.request<CieloPayload>("PUT", `/3.0/sales/${tx}/capture`, { Amount: amountCents });
    const outcome = cieloStatus(data)?.outcome ?? "pendente";
    // "aprovado" SÓ com PaymentConfirmed / Status 4 explícito.
    if (outcome === "aprovado") return { status: "aprovado", amountCents };
    if (outcome === "autorizado") return { status: "autorizado", amountCents };
    if (outcome === "recusado" || outcome === "expirado" || outcome === "estornado") {
      return { status: "recusado", amountCents };
    }
    return { status: "pendente", amountCents };
  }

  async refund(tx: string, amountCents: number): Promise<RefundResult> {
    const data = await this.request<CieloPayload>("PUT", `/3.0/sales/${tx}/void`, { Amount: amountCents });
    const outcome = cieloStatus(data)?.outcome ?? "pendente";
    if (outcome === "estornado" || outcome === "expirado") {
      return { providerRefundId: String(data.PaymentId ?? tx), status: "estornado" };
    }
    return { providerRefundId: String(data.PaymentId ?? tx), status: "recusado" };
  }

  /** Consulta a transação — fonte da verdade do status (doc Cielo). */
  async queryPayment(providerTransactionId: string): Promise<QueryPaymentResult> {
    const data = await this.request<CieloPayload>("GET", `/3.0/sales/${providerTransactionId}`);
    const status = cieloStatus(data);
    if (!status) {
      throw new Error(`Cielo: resposta sem status reconhecível para ${providerTransactionId}.`);
    }
    const amount = data.Amount ?? data.Payment?.Amount;
    return {
      status:
        status.outcome === "aprovado"
          ? "aprovado"
          : status.outcome === "recusado"
            ? "recusado"
            : status.outcome === "autorizado"
              ? "autorizado"
              : status.outcome === "estornado"
                ? "estornado"
                : status.outcome === "expirado"
                  ? "expirado"
                  : "pendente",
      amountCents: typeof amount === "number" ? amount : undefined,
      currency: typeof amount === "number" ? "BRL" : undefined,
      raw: data,
    };
  }

  verifyWebhookSignature(
    _rawBody: string,
    signature: string | undefined,
    context?: WebhookSignatureContext,
  ): boolean {
    // Autenticação por headers estáticos: a Cielo reenvia, no pedido, o
    // merchant id e a merchant key configurados no painel.
    const receivedId = headerValue(context?.headers, "x-cielo-merchant-id") ?? signature;
    const receivedKey = headerValue(context?.headers, "x-cielo-merchant-key");
    if (!receivedId || !receivedKey) return false;
    if (!timingSafeEqualHex(this.merchantId, receivedId)) return false;
    return timingSafeEqualHex(this.merchantKey, receivedKey);
  }

  parseWebhook(rawBody: string): NormalizedWebhookEvent {
    const body = JSON.parse(rawBody) as {
      PaymentId?: string;
      RecurrentPaymentId?: string;
      ChangeType?: number | string;
    };
    const changeType = Number(body.ChangeType);
    const mapped = CHANGE_TYPE_EVENT[changeType];
    if (!mapped) {
      throw new Error(`ChangeType da Cielo não suportado: ${body.ChangeType ?? "(vazio)"}`);
    }
    const paymentId = String(body.PaymentId ?? "");
    if (!paymentId) throw new Error("Notificação da Cielo sem PaymentId.");
    return {
      eventId: `cl:${paymentId}:${changeType}`,
      type: mapped,
      providerTransactionId: paymentId,
      disputeId: mapped === "chargeback.received" || mapped === "chargeback.resolved" ? paymentId : undefined,
      raw: body,
    };
  }
}
