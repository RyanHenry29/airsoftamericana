import crypto from 'node:crypto';
import type { PaymentAdapter, CreatePaymentInput, CreatePaymentResult, CaptureResult, RefundResult, NormalizedWebhookEvent, QueryPaymentResult, WebhookSignatureContext } from './types.js';

/**
 * PagBank Payment Adapter
 * 
 * Integração com a API do PagBank para processamento de pagamentos.
 * Suporta Pix, cartão (com parcelamento) e boleto.
 */
export class PagBankAdapter implements PaymentAdapter {
  readonly provider = 'pagbank';
  readonly signatureHeader = 'x-pagbank-signature';
  readonly webhookEchoesAccountId = true;

  private baseUrl: string;
  private accountId: string;
  private token: string;
  private environment: 'sandbox' | 'production';

  constructor(config: {
    baseUrl?: string;
    accountId: string;
    token: string;
    environment?: 'sandbox' | 'production';
    provider?: string; // For aceitar config de backup
  }) {
    this.baseUrl = config.baseUrl ?? 'https://api.pagbank.com';
    this.accountId = config.accountId;
    this.token = config.token;
    this.environment = config.environment ?? 'sandbox';
  }

  isConfigured(): boolean {
    return !!this.accountId && !!this.token;
  }

  supportsMethod(method: string): boolean {
    return ['pix', 'cartao', 'boleto'].includes(method);
  }

  private async createRequest(
    path: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    body?: Record<string, unknown>
  ): Promise<Response> {
    const url = `${this.baseUrl}${path}`;
    const headers: HeadersInit = {
      'Authorization': `Basic ${Buffer.from(this.token).toString('base64')}`,
      'Content-Type': 'application/json',
      'PagBank-Request-Id': crypto.randomUUID(),
    };

    if (this.environment === 'production') {
      headers['PagBank-Merchant-Id'] = this.accountId;
    }

    return fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const path = '/transactions';
    
    const body: Record<string, unknown> = {
      payment_type: this.getPaymentType(input.method),
      payment_method: input.method,
      order: {
        amount: Math.round(input.amountCents / 100),
        currency: 'BRL',
        order_date: new Date().toISOString(),
        description: `Pedido #${input.orderId.slice(0, 8)}`,
        order_id: input.orderId,
      },
      customer: {
        name: input.customer.name,
        email: input.customer.email,
        ...(input.customer.cpf ? { cpf: input.customer.cpf } : {}),
        ...(input.customer.phone ? { phone: input.customer.phone } : {}),
      },
    };

    if (input.method === 'cartao') {
      (body as Record<string, unknown>).payment_type_options = {
        card: {
          installment: input.installments ?? 1,
          interest_rate: input.installments && input.installments > 1 ? 0 : undefined,
        },
      };
    }

    if (input.method === 'pix') {
      (body as Record<string, unknown>).payment_type_options = {
        pix: {
          notify_url: `${process.env.STORE_URL}/api/webhooks/pagbank`,
        },
      };
    }

    const response = await this.createRequest(path, 'POST', body);

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || `PagBank error: ${response.status}`);
    }

    const data = (await response.json()) as PagBank.TransactionResponse;

    if (!data.success) {
      throw new Error(data.message || 'PagBank transaction failed');
    }

    return {
      providerTransactionId: data.transaction_id ?? '',
      status: this.narrowCreateStatus(this.mapStatus(data.status ?? '')),
      expiresAt: data.expires_at ? new Date(data.expires_at) : undefined,
    };
  }

  async capture(providerTransactionId: string, amountCents: number): Promise<CaptureResult> {
    const response = await this.createRequest(
      `/transactions/${providerTransactionId}/capture`,
      'PUT',
      { amount: Math.round(amountCents / 100) }
    );

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || `PagBank capture error: ${response.status}`);
    }

    const data = (await response.json()) as PagBank.TransactionResponse;
    return {
      status: this.narrowCreateStatus(this.mapStatus(data.status ?? '')),
      amountCents,
    };
  }

  async refund(providerTransactionId: string, amountCents: number): Promise<RefundResult> {
    const response = await this.createRequest(
      `/transactions/${providerTransactionId}/refund`,
      'PUT',
      { amount: Math.round(amountCents / 100) }
    );

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || `PagBank refund error: ${response.status}`);
    }

    const data = (await response.json()) as PagBank.TransactionResponse;
    return {
      providerRefundId: data.refund_id ?? data.transaction_id ?? providerTransactionId,
      status: data.refunded ? 'estornado' : 'recusado',
    };
  }

  verifyWebhookSignature(rawBody: string, signature: string | undefined, context?: WebhookSignatureContext): boolean {
    if (!signature) return false;
    
    const expectedSignature = crypto
      .createHmac('sha256', this.token)
      .update(rawBody)
      .digest('hex');

    const a = Buffer.from(signature);
    const b = Buffer.from(expectedSignature);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  parseWebhook(rawBody: string): NormalizedWebhookEvent {
    const payload = JSON.parse(rawBody) as PagBank.WebhookPayload;
    
    let type: NormalizedWebhookEvent['type'] = 'payment.pending';
    switch (payload.event) {
      case 'transaction.opened':
      case 'transaction.authorized':
        type = 'payment.pending';
        break;
      case 'transaction.captured':
        type = 'payment.approved';
        break;
      case 'transaction.cancelled':
        type = 'payment.recused';
        break;
      case 'transaction.refunded':
        type = 'payment.refunded';
        break;
      case 'chargeback.received':
        type = 'chargeback.received';
        break;
      case 'chargeback.resolved':
        type = 'chargeback.resolved';
        break;
    }

    return {
      eventId: payload.id,
      type,
      providerTransactionId: payload.transaction?.id,
      amountCents: payload.transaction?.amount ? Math.round(payload.transaction.amount * 100) : undefined,
      currency: payload.transaction?.currency,
      externalReference: payload.transaction?.orderId,
      accountId: payload.accountId,
      disputeId: payload.chargeback?.id,
      disputeReason: payload.chargeback?.reason,
      respondBy: payload.chargeback?.respondBy ? new Date(payload.chargeback.respondBy) : undefined,
      raw: payload,
    };
  }

  async queryPayment?(providerTransactionId: string): Promise<QueryPaymentResult> {
    const response = await this.createRequest(`/transactions/${providerTransactionId}`, 'GET');

    if (!response.ok) {
      // Convenção do PaymentAdapter: queryPayment LANÇA quando não encontra
      // (null é só para queryPaymentByOrder).
      if (response.status === 404) throw new Error(`PagBank: transação ${providerTransactionId} não encontrada`);
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || `PagBank query error: ${response.status}`);
    }

    const data = (await response.json()) as PagBank.TransactionResponse;

    if (!data.success) {
      throw new Error(data.message || 'PagBank query failed');
    }

    return {
      status: this.mapStatus(data.status ?? ''),
      amountCents: data.order?.amount != null ? Math.round(data.order.amount * 100) : undefined,
      currency: 'BRL',
      raw: data,
    };
  }

  private getPaymentType(method: string): 'PIX' | 'CREDIT_CARD' | 'BOLETO' {
    switch (method) {
      case 'pix': return 'PIX';
      case 'cartao': return 'CREDIT_CARD';
      case 'boleto': return 'BOLETO';
      default: return 'CREDIT_CARD';
    }
  }

  /**
   * CreatePayment/Capture só aceitam 4 status; `expirado`/`estornado` vindos
   * da consulta ampla viram `recusado` nesses contextos de escrita.
   */
  private narrowCreateStatus(
    status: QueryPaymentResult['status'],
  ): 'pendente' | 'autorizado' | 'aprovado' | 'recusado' {
    return status === 'expirado' || status === 'estornado' ? 'recusado' : status;
  }

  private mapStatus(status: string): QueryPaymentResult['status'] {
    switch (status?.toLowerCase()) {
      case 'captured':
      case 'approved':
      case 'paid':
        return 'aprovado';
      case 'authorized':
        return 'autorizado';
      case 'voided':
      case 'cancelled':
        return 'recusado';
      case 'refunded':
        return 'estornado';
      case 'expired':
        return 'expirado';
      default:
        return 'pendente';
    }
  }
}

namespace PagBank {
  export interface TransactionResponse {
    success: boolean;
    status?: string;
    transaction_id?: string;
    order?: {
      id?: string;
      amount?: number;
    };
    refunded?: boolean;
    refund_id?: string;
    expires_at?: string;
    message?: string;
    links?: Array<{ rel: string; href: string }>;
  }

  export interface WebhookPayload {
    id: string;
    event: string;
    accountId: string;
    transaction?: {
      id: string;
      amount?: number;
      currency?: string;
      orderId?: string;
      status?: string;
      refunded?: boolean;
    };
    chargeback?: {
      id?: string;
      reason?: string;
      respondBy?: string;
    };
    data?: Record<string, unknown>;
  }
}