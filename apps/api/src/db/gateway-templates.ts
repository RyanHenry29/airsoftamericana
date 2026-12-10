/**
 * Templates de configuração de gateways para seed/inicialização
 * 
 * Estes são templates seguros para popular o sistema com gateways
 * de pagamento preconfigurados. Os credenciais reais DEVEM ser
 * configurados pelo lojista via admin.
 */

import type { Db } from './index.js';
import { schema } from './index.js';
import { eq } from 'drizzle-orm';
import { encryptCredentials } from '../services/payments/types.js';

/**
 * Templates de gateways com URLs de sandbox públicos
 */
export const GATEWAY_TEMPLATES = {
  pagbank: {
    provider: 'pagbank',
    baseUrl: 'https://sandbox.pagseguro.com.br',
    name: 'PagBank (Sandbox)',
    description: 'Gateway completo com PIX, cartão e boleto - SANDBOX',
    methods: ['pix', 'cartao', 'boleto'],
    captureAfterReview: false,
    require3ds: true,
    pixDiscountPercent: 0,
    credentialsTemplate: {
      accountId: '',
      token: '',
      sandbox: true,
    },
  },

  mercadopago: {
    provider: 'mercadopago',
    baseUrl: 'https://api.mercadopago.com',
    name: 'Mercado Pago',
    description: 'Integração oficial com Mercado Pago',
    methods: ['pix', 'cartao', 'boleto'],
    captureAfterReview: false,
    require3ds: true,
    pixDiscountPercent: 0,
    credentialsTemplate: {
      accessToken: '',
      sandbox: true,
    },
  },

  generic: {
    provider: 'custom_gateway',
    baseUrl: '',
    name: 'Meu Gateway Personalizado',
    description: 'Configure qualquer gateway HTTP padrão',
    methods: ['pix', 'cartao', 'boleto'],
    captureAfterReview: false,
    require3ds: false,
    pixDiscountPercent: 0,
    credentialsTemplate: {
      apiKey: '',
      baseUrl: '',
      accountId: '',
      createPaymentPath: '/payments',
      capturePath: '/payments/{id}/capture',
      refundPath: '/payments/{id}/refund',
      statusField: 'status',
    },
  },
} as const;

/**
 * Carrega templates de gateway no banco
 * Executa apenas se não existirem
 */
export async function seedGatewayTemplates(db: Db): Promise<void> {
  // Verifica se já existem
  const existing = await db.select().from(schema.gatewayConfigs).limit(1);
  
  if (existing.length > 0) {
    console.log('[Seed Gateways] Gateways já configurados, pulando seed');
    return;
  }

  // Insere templates como não configurados (sem credenciais)
  for (const [key, template] of Object.entries(GATEWAY_TEMPLATES)) {
    const [row] = await db
      .insert(schema.gatewayConfigs)
      .values({
        provider: template.provider,
        enabled: false, // NÃO habilitado por padrão - requer configuração
        isDefault: key === 'pagbank',
        methods: template.methods,
        captureAfterReview: template.captureAfterReview,
        require3ds: template.require3ds,
        pixDiscountPercent: template.pixDiscountPercent,
        credentialsEncrypted: null, // Sem credenciais - deve ser configurado
      })
      .returning();

    console.log(`[Seed Gateways] Template criado: ${template.name} (${template.provider})`);
  }
}

/**
 * Ativa um gateway configurado pelo lojista
 */
export async function activateGateway(db: Db, provider: string, credentials: Record<string, string>): Promise<void> {
  // Mesma cifragem usada na leitura (decryptCredentials) — base64 NÃO é cifragem.
  const encrypted = encryptCredentials(credentials);
  
  await db
    .update(schema.gatewayConfigs)
    .set({
      enabled: true,
      credentialsEncrypted: encrypted,
      updatedAt: new Date(),
    })
    .where(eq(schema.gatewayConfigs.provider, provider));
}

/**
 * Configurações padrões para desenvolvimento
 */
export const DEV_GATEWAY_CONFIG = {
  sandbox: {
    provider: 'sandbox',
    description: 'Gateway de teste - não usa provedor real',
    mockResponses: true,
    delayMs: 100,
    successRate: 0.95,
  },
};