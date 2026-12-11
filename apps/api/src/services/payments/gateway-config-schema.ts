/**
 * Schema de validação para configuração de gateways genéricos
 * 
 * Este schema permite ao lojista configurar qualquer gateway de pagamento
 * sem precisar de código adicional. Basta fornecer as URLs e mapeamentos.
 */

import { z } from 'zod';

/**
 * Anti-SSRF para a baseUrl do gateway genérico: o servidor busca essa URL
 * em nome da loja. Só https público — nada de localhost, IP privado/
 * reservado/link-local (incl. metadata 169.254.169.254) nem userinfo.
 * Quem define a baseUrl é admin (settings:update); isto é defesa em
 * profundidade contra conta privilegiada comprometida e erro de config.
 */
function isPrivateHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.intranet')) return true;
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const a = Number(v4[1]); const b = Number(v4[2]);
    return a === 0 || a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224;
  }
  if (h.includes(':')) {
    const clean = h.replace(/^\[|\]$/g, '');
    return clean === '::1' || clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb') || clean.startsWith('fc') || clean.startsWith('fd');
  }
  return false;
}

function isSafeGatewayBaseUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && !isPrivateHostname(u.hostname);
  } catch {
    return false;
  }
}

export const GenericGatewayConfigSchema = z.object({
  // Básico
  provider: z.string().min(1, 'Nome do provider é obrigatório'),
  baseUrl: z.string().url('URL base deve ser um URL válido').refine(isSafeGatewayBaseUrl, 'URL base precisa ser https pública (sem host local/privado)'),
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
  baseUrl: z.string().url().refine(isSafeGatewayBaseUrl, 'URL base precisa ser https pública (sem host local/privado)'),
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