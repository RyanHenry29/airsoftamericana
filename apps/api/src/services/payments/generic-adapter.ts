import crypto from 'node:crypto';
import type { PaymentAdapter, CreatePaymentInput, CreatePaymentResult, CaptureResult, RefundResult, NormalizedWebhookEvent, QueryPaymentResult, WebhookSignatureContext } from './types.js';

/**
 * Generic Payment Gateway Adapter
 * 
 * Adaptador universal para qualquer gateway de pagamento.
 * Configurado dinamicamente via admin com templates de request/response.
 */
export class GenericPaymentAdapter implements PaymentAdapter {
  readonly provider: string;
  readonly signatureHeader: string;
  readonly webhookEchoesAccountId: boolean | undefined;
  
  private config: GenericGatewayConfig;

  constructor(provider: string, config: GenericGatewayConfig) {
    this.provider = provider;
    this.config = config;
    this.signatureHeader = config.webhookSignatureHeader ?? 'x-signature';
    this.webhookEchoesAccountId = config.webhookEchoesAccountId;
  }

  isConfigured(): boolean {
    return !!this.config.baseUrl && !!this.config.apiKey;
  }

  supportsMethod(method: string): boolean {
    // Fail-closed: sem lista configurada, não afirma suportar meio nenhum.
    return this.config.supportedMethods?.includes(method) ?? false;
  }

  private async createRequest(
    path: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    body?: Record<string, unknown>,
    headers?: Record<string, string>
  ): Promise<Response> {
    const url = `${this.config.baseUrl}${path}`;
    const defaultHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (this.config.apiKey) {
      defaultHeaders[this.config.apiKeyHeader ?? 'Authorization'] = 
        this.config.apiKey.startsWith('Bearer ') 
          ? this.config.apiKey 
          : `Bearer ${this.config.apiKey}`;
    }

    // Timeout por tentativa (timeoutMs, default 15s). Retry SOMENTE em GET
    // (consultas são leituras idempotentes): POST/PUT de pagamento NUNCA
    // repetem sozinhos — repetir criação/captura/estorno arrisca cobrança
    // duplicada no provedor.
    const timeoutMs = this.config.timeoutMs ?? 15_000;
    const maxAttempts = method === 'GET' ? 1 + (this.config.retryAttempts ?? 0) : 1;
    let delayMs = this.config.retryDelayMs ?? 250;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await fetch(url, {
          method,
          headers: { ...defaultHeaders, ...headers },
          body: body ? JSON.stringify(this.transformBody(body)) : undefined,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.status >= 500 && attempt < maxAttempts) {
          lastError = new Error(`${this.provider} HTTP ${response.status} (tentativa ${attempt}/${maxAttempts})`);
        } else {
          return response;
        }
      } catch (err) {
        lastError = err;
        if (attempt >= maxAttempts) throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      delayMs *= 2;
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError ?? 'falha de rede no gateway'));
  }

  /**
   * Transforma o corpo da requisição conforme o template configurado
   */
  private transformBody(body: Record<string, unknown>): Record<string, unknown> {
    const template = this.config.requestTemplate ?? {};
    return {
      ...body,
      ...template,
    } as Record<string, unknown>;
  }

  /**
   * Mapeia o status da resposta para status padronizado
   */
  private mapStatus(response: Record<string, unknown>): string {
    // Primeiro tenta mapear usando o template de status
    if (this.config.statusMapping) {
      const rawStatus = this.getNestedProperty(response, this.config.statusField ?? 'status');
      const mapped = this.config.statusMapping[rawStatus as string];
      if (mapped) return mapped;
    }
    
    // Fallback: detecta status conhecido
    const status = typeof response.status === 'string' 
      ? response.status 
      : String(response.status ?? '');
    
    if (['aprovado', 'approved', 'paid', 'captured', 'success'].includes(status.toLowerCase())) {
      return 'aprovado';
    }
    if (['autorizado', 'authorized', 'pending', 'awaiting'].includes(status.toLowerCase())) {
      return 'autorizado';
    }
    if (['recusado', 'cancelled', 'voided', 'rejected'].includes(status.toLowerCase())) {
      return 'recusado';
    }
    if (['expirado', 'expired'].includes(status.toLowerCase())) {
      return 'expirado';
    }
    if (['estornado', 'refunded'].includes(status.toLowerCase())) {
      return 'estornado';
    }
    
    return 'pendente';
  }

  private getNestedProperty(obj: Record<string, unknown>, path: string): unknown {
    return path.split('.').reduce((acc: unknown, key) => {
      if (acc && typeof acc === 'object') {
        return (acc as Record<string, unknown>)[key];
      }
      return undefined;
    }, obj);
  }

  /** mapStatus pode cair em expirado/estornado — fora da união de criação/captura. */
  private toFlowStatus(mapped: string): 'pendente' | 'autorizado' | 'aprovado' | 'recusado' {
    return mapped === 'aprovado' || mapped === 'autorizado' || mapped === 'recusado' ? mapped : 'pendente';
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const path = this.config.createPaymentPath ?? '/payments';
    
    const body: Record<string, unknown> = {};

    if (this.config.mapRequestFields) {
      // Mapeia campos usando o template
      Object.entries(this.config.mapRequestFields).forEach(([target, source]) => {
        const value = this.getNestedProperty(input as unknown as Record<string, unknown>, source as string);
        if (value !== undefined) {
          body[target] = value;
        }
      });
    } else {
      // Mapeamento padrão: valor EXATO (nunca arredondar centavos para reais
      // inteiros — divergência de centavos quebra a conciliação). Gateways
      // que cobram em centavos usam amount_cents ou mapRequestFields.
      body.amount = input.amountCents / 100;
      body.amount_cents = input.amountCents;
      body.currency = 'BRL';
      body.description = `Pedido ${input.orderId}`;
      body.order_id = input.orderId;
      body.customer = input.customer;
    }

    if (input.method === 'cartao' && input.cardToken) {
      body.card_token = input.cardToken;
      if (input.installments) {
        body.installments = input.installments;
      }
    }

    if (input.method === 'pix') {
      body.payment_method = 'PIX';
      if (this.config.pixOptions) {
        body.pix = this.config.pixOptions;
      }
    }

    const response = await this.createRequest(path, 'POST', body);

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || `${this.provider} error: ${response.status}`);
    }

    const data = (await response.json()) as Record<string, unknown>;
    const mappedData = this.mapResponse(data);
    const transactionId = mappedData.transactionId ?? mappedData.id;
    // Sem id, o checkout gravaria um pagamento com providerTransactionId ""
    // (inconciliável). Falha clara aqui — o lojista corrige o responseMapping.
    if (transactionId == null || String(transactionId) === '') {
      throw new Error(
        `${this.provider}: resposta de criação sem identificador da transação — confira baseUrl/responseMapping do gateway.`,
      );
    }

    return {
      providerTransactionId: String(transactionId),
      status: this.toFlowStatus(this.mapStatus(mappedData)),
      payload: JSON.stringify(mappedData),
      expiresAt: mappedData.expiresAt ? new Date(mappedData.expiresAt as string) : undefined,
    };
  }

  async capture(providerTransactionId: string, amountCents: number): Promise<CaptureResult> {
    const path = (this.config.capturePath ?? '/payments').replace('{id}', providerTransactionId);
    
    const response = await this.createRequest(path, 'PUT', {
      amount: amountCents / 100,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || `${this.provider} capture error: ${response.status}`);
    }

    const data = (await response.json()) as Record<string, unknown>;
    const mappedData = this.mapResponse(data);

    return {
      status: this.toFlowStatus(this.mapStatus(mappedData)),
      amountCents,
    };
  }

  async refund(providerTransactionId: string, amountCents: number): Promise<RefundResult> {
    const path = (this.config.refundPath ?? '/payments').replace('{id}', providerTransactionId);
    
    const response = await this.createRequest(path, 'PUT', {
      amount: amountCents / 100,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || `${this.provider} refund error: ${response.status}`);
    }

    const data = (await response.json()) as Record<string, unknown>;

    return {
      providerRefundId: String(data.refund_id ?? data.id ?? providerTransactionId),
      // RefundResult só admite estornado|recusado — qualquer outro desfecho
      // mapeado é tratado como não-estornado (revisão manual no painel).
      status: this.mapStatus(data) === 'estornado' ? 'estornado' : 'recusado',
    };
  }

  verifyWebhookSignature(rawBody: string, signature: string | undefined, context?: WebhookSignatureContext): boolean {
    // Fail-closed: sem assinatura nunca confere — não existe flag para
    // desligar a verificação. Segredo é só o de webhook; apiKey NÃO serve
    // como fallback (credenciais distintas, vazamento de uma não pode
    // forjar a outra).
    if (!signature) return false;

    const secret = this.config.webhookSecret ?? '';
    if (!secret) return false;

    const expected = crypto
      .createHmac('sha256', secret)
      .update(rawBody)
      .digest();

    // Aceita hex (padrão) ou base64 — mesmo critério do webhook do Melhor
    // Envio (services/shipping/melhor-envio.ts): provedores genéricos usam
    // os dois formatos. A comparação é sobre os BYTES do digest, em tempo
    // constante; qualquer outro formato/tamanho é recusa.
    const received = signature.trim().replace(/^sha256=/i, '');
    let given: Buffer;
    if (/^[0-9a-fA-F]{64}$/.test(received)) {
      given = Buffer.from(received, 'hex');
    } else {
      try {
        given = Buffer.from(received, 'base64');
      } catch {
        return false;
      }
    }
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  }

  parseWebhook(rawBody: string): NormalizedWebhookEvent {
    const payload = JSON.parse(rawBody) as Record<string, unknown>;
    const mapped = this.mapWebhookPayload(payload);

    let type: NormalizedWebhookEvent['type'] = 'payment.pending';
    
    if (this.config.webhookEventTypeField) {
      const eventType = String(this.getNestedProperty(payload, this.config.webhookEventTypeField) ?? '');
      type = this.normalizeEventType(eventType);
    }

    const asStr = (v: unknown): string | undefined =>
      v == null ? undefined : typeof v === 'string' ? v : String(v);

    // eventId vazio colidiria na idempotência (routes/webhooks.ts chaveia por
    // provider+eventId): todo evento sem id viraria "duplicata" do anterior.
    const eventId = String(mapped.eventId ?? mapped.id ?? '');
    if (!eventId) {
      throw new Error(
        `${this.provider}: webhook sem identificador do evento (id/eventId ausente) — confira webhookPayloadTemplate do gateway.`,
      );
    }

    return {
      eventId,
      type,
      providerTransactionId: asStr(mapped.providerTransactionId ?? mapped.transactionId ?? mapped.id),
      amountCents: mapped.amount ? Math.round(Number(mapped.amount) * 100) : undefined,
      currency: typeof mapped.currency === 'string' ? mapped.currency : undefined,
      externalReference: asStr(mapped.externalReference ?? mapped.orderId ?? mapped.order_id),
      accountId: this.config.accountId,
      disputeId: asStr(mapped.disputeId ?? mapped.chargebackId),
      disputeReason: asStr(mapped.disputeReason ?? mapped.chargebackReason),
      respondBy: mapped.respondBy ? new Date(asStr(mapped.respondBy)!) : undefined,
      raw: payload,
    };
  }

  private mapWebhookPayload(payload: Record<string, unknown>): Record<string, unknown> {
    if (!this.config.webhookPayloadTemplate) return payload;
    
    const result: Record<string, unknown> = {};
    
    Object.entries(this.config.webhookPayloadTemplate).forEach(([target, source]) => {
      const value = this.getNestedProperty(payload, source as string);
      if (value !== undefined) {
        result[target] = value;
      }
    });
    
    return result;
  }

  private normalizeEventType(eventType: string): NormalizedWebhookEvent['type'] {
    const type = eventType.toLowerCase();
    
    if (['payment.approved', 'payment.success', 'transaction.captured', 'paid'].includes(type)) {
      return 'payment.approved';
    }
    if (['payment.recused', 'payment.rejected', 'transaction.cancelled', 'cancelled'].includes(type)) {
      return 'payment.recused';
    }
    if (['payment.expired', 'transaction.expired', 'expired'].includes(type)) {
      return 'payment.expired';
    }
    if (['payment.refunded', 'transaction.refunded', 'refunded'].includes(type)) {
      return 'payment.refunded';
    }
    if (['payment.pending', 'transaction.authorized', 'pending'].includes(type)) {
      return 'payment.pending';
    }
    if (['chargeback.received', 'transaction.chargeback', 'dispute'].includes(type)) {
      return 'chargeback.received';
    }
    if (['chargeback.resolved', 'chargeback.won', 'chargeback.closed'].includes(type)) {
      return 'chargeback.resolved';
    }
    
    return 'payment.pending';
  }

  private mapResponse(data: Record<string, unknown>): Record<string, unknown> {
    if (!this.config.responseMapping) return data;
    
    const result: Record<string, unknown> = {};
    
    Object.entries(this.config.responseMapping).forEach(([target, source]) => {
      const value = this.getNestedProperty(data, source as string);
      if (value !== undefined) {
        result[target] = value;
      }
    });
    
    return result;
  }

  async queryPayment(providerTransactionId: string): Promise<QueryPaymentResult> {
    const path = (this.config.queryPath ?? '/payments').replace('{id}', providerTransactionId);

    const response = await this.createRequest(path, 'GET');

    if (!response.ok) {
      // Contrato PaymentAdapter.queryPayment: não-encontrado LANÇA (os
      // chamadores tratam como gateway indisponível e mantêm pendente).
      if (response.status === 404) throw new Error(`${this.provider}: pagamento ${providerTransactionId} não encontrado`);
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || `${this.provider} query error: ${response.status}`);
    }

    const data = (await response.json()) as Record<string, unknown>;
    const mappedData = this.mapResponse(data);

    return {
      status: this.mapStatus(mappedData) as 'pendente' | 'autorizado' | 'aprovado' | 'recusado' | 'expirado' | 'estornado',
      amountCents: Math.round(Number(mappedData.amount ?? 0) * 100),
      currency: typeof mappedData.currency === 'string' ? mappedData.currency : undefined,
      raw: data,
    };
  }

  async queryPaymentByOrder(orderId: string): Promise<QueryPaymentResult | null> {
    if (!this.config.orderIdField) return null;
    
    const path = (this.config.queryByOrderPath ?? '/payments').replace('{id}', orderId);
    
    const response = await this.createRequest(path, 'GET');

    if (!response.ok) {
      if (response.status === 404) return null;
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || `${this.provider} query error: ${response.status}`);
    }

    const data = (await response.json()) as Record<string, unknown>;
    const mappedData = this.mapResponse(data);

    return {
      status: this.mapStatus(mappedData) as 'pendente' | 'autorizado' | 'aprovado' | 'recusado' | 'expirado' | 'estornado',
      amountCents: Math.round(Number(mappedData.amount ?? 0) * 100),
      currency: mappedData.currency as string | undefined,
      raw: data,
    };
  }
}

/**
 * Configuração dinâmica de gateway via admin
 */
export interface GenericGatewayConfig {
  baseUrl: string;
  apiKey: string;
  accountId?: string;
  apiKeyHeader?: string;
  supportedMethods?: string[];
  
  // Templates de request
  createPaymentPath?: string;
  capturePath?: string;  // com {id} placeholder
  refundPath?: string;   // com {id} placeholder
  queryPath?: string;
  queryByOrderPath?: string;
  
  // Mapeamento de campos
  mapRequestFields?: Record<string, string>;  // target -> source path
  requestTemplate?: Record<string, unknown>;  // campos fixos mesclados ao corpo
  responseMapping?: Record<string, string>;   // target -> source path
  webhookPayloadTemplate?: Record<string, string>;  // target -> source path
  webhookSignatureHeader?: string;
  webhookSecret?: string;
  webhookEventTypeField?: string;
  webhookEchoesAccountId?: boolean;
  
  // Campos específicos
  statusField?: string;
  statusMapping?: Record<string, string>;
  orderIdField?: string;
  pixOptions?: Record<string, unknown>;
  
  // Timeouts
  timeoutMs?: number;
  retryAttempts?: number;
  retryDelayMs?: number;
}