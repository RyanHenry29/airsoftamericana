/**
 * Schema de validação para configuração de gateways genéricos
 * 
 * Este schema permite ao lojista configurar qualquer gateway de pagamento
 * sem precisar de código adicional. Basta fornecer as URLs e mapeamentos.
 */

import { z } from 'zod';

export const GenericGatewayConfigSchema = z.object({
  // Básico
  provider: z.string().min(1, 'Nome do provider é obrigatório'),
  baseUrl: z.string().url('URL base deve ser um URL válido'),
  apiKey: z.string().min(1, 'API Key é obrigatório'),
  accountId: z.string().optional(),
  
  // Headers de autenticação
  apiKeyHeader: z.string().optional().default('Authorization'),
  
  // Webhooks
  webhookSignatureHeader: z.string().optional(),
  webhookSecret: z.string().optional(),
  webhookEchoesAccountId: z.boolean().optional(),
  disableWebhookSignature: z.boolean().optional(),
  
  // Caminhos da API
  createPaymentPath: z.string().optional(),
  capturePath: z.string().optional(),
  refundPath: z.string().optional(),
  queryPath: z.string().optional(),
  queryByOrderPath: z.string().optional(),
  
  // Mapeamento de campos
  mapRequestFields: z.record(z.string(), z.string()).optional(),
  responseMapping: z.record(z.string(), z.string()).optional(),
  webhookPayloadTemplate: z.record(z.string(), z.string()).optional(),
  statusMapping: z.record(z.string(), z.string()).optional(),
  statusField: z.string().optional(),
  orderIdField: z.string().optional(),
  
  // PIX
  pixOptions: z.record(z.string(), z.unknown()).optional(),
  
  // Métodos suportados
  methods: z.array(z.enum(['pix', 'cartao', 'boleto'])).min(1),
  
  // Segurança
  require3ds: z.boolean().optional(),
  captureAfterReview: z.boolean().optional(),
  pixDiscountPercent: z.number().min(0).max(100).optional(),
  
  // Timeouts
  timeoutMs: z.number().min(1000).max(30000).optional(),
  retryAttempts: z.number().min(0).max(5).optional(),
  retryDelayMs: z.number().min(100).max(10000).optional(),
});

/**
 * Schema para teste de conexão
 */
export const GatewayTestSchema = z.object({
  provider: z.string().min(1),
  baseUrl: z.string().url(),
  apiKey: z.string().min(1),
  testEndpoint: z.string().optional(),
});

/**
 * Templates pré-configurados para gateways populares
 */
export const GATEWAY_TEMPLATES = {
  pagbank: {
    name: 'PagBank (Recomendado)',
    description: 'Gateway completo com PIX, cartão e boleto. Suporta 3DS, captura pós-análise e disputas.',
    createPaymentPath: '/transactions',
    capturePath: '/transactions/{id}/capture',
    refundPath: '/transactions/{id}/refund',
    queryPath: '/transactions/{id}',
    webhookEventField: 'event',
    statusField: 'status',
    responseMapping: {
      id: 'transaction_id',
      status: 'status',
      amount: 'order.amount',
      currency: 'order.currency',
      expiresAt: 'expires_at',
      transactionId: 'transaction_id',
    },
    statusMapping: {
      captured: 'aprovado',
      authorized: 'autorizado',
      captured_pending: 'autorizado',
      cancelled: 'recusado',
      refunded: 'estornado',
      expired: 'expirado',
    },
    webhookSignatureHeader: 'x-pagbank-signature',
    methods: ['pix', 'cartao', 'boleto'],
  },
  
  generic: {
    name: 'Gateway Genérico (Custom)',
    description: 'Configure qualquer gateway HTTP. Preencha os campos abaixo.',
    createPaymentPath: '/payments',
    capturePath: '/payments/{id}/capture',
    refundPath: '/payments/{id}/refund',
    statusField: 'status',
    methods: ['pix', 'cartao', 'boleto'],
  },
} as const;

/**
 * Interface para o frontend do admin
 */
export interface GatewayTemplate {
  name: string;
  description: string;
  provider: string;
  createPaymentPath?: string;
  capturePath?: string;
  refundPath?: string;
  queryPath?: string;
  webhookEventField?: string;
  statusField?: string;
  responseMapping?: Record<string, string>;
  statusMapping?: Record<string, string>;
  webhookSignatureHeader?: string;
  methods: readonly string[];
}

/**
 * Configuração padrão para novo gateway
 */
export const DEFAULT_GENERIC_CONFIG: Record<string, unknown> = {
  provider: 'meu_gateway',
  baseUrl: '',
  apiKey: '',
  createPaymentPath: '/payments',
  capturePath: '/payments/{id}/capture',
  refundPath: '/payments/{id}/refund',
  statusField: 'status',
  methods: ['pix', 'cartao', 'boleto'],
  supportedMethods: ['pix', 'cartao', 'boleto'],
  webhookSignatureHeader: 'x-signature',
};