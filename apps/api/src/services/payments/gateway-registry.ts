/**
 * Gateway Registry - Utilitários para carregamento de gateways
 */

import type { Db } from '../../db/index.js';
import { schema } from '../../db/index.js';
import { eq } from 'drizzle-orm';

/**
 * Carrega todas as configurações de gateways habilitados do banco de dados
 */
export async function loadAllGatewayConfigs(db: Db): Promise<Array<(typeof schema.gatewayConfigs.$inferSelect) & { methods: string[] }>> {
  const rows = await db.select().from(schema.gatewayConfigs).where(eq(schema.gatewayConfigs.enabled, true));
  // `methods` é jsonb (unknown): normaliza para string[] para o chamador.
  return rows.map((row) => ({
    ...row,
    methods: Array.isArray(row.methods) ? row.methods.map(String) : [],
  }));
}

/**
 * Templates comuns para gateways brasileiros
 */
export const COMMON_TEMPLATES = {
  pagbank: {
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
      'captured': 'aprovado',
      'authorized': 'autorizado',
      'captured_pending': 'autorizado',
      'cancelled': 'recusado',
      'refunded': 'estornado',
      'expired': 'expirado',
    },
  },
  
  asaas: {
    createPaymentPath: '/charges',
    capturePath: '/charges/{id}',
    refundPath: '/charges/{id}/refunds',
    queryPath: '/charges/{id}',
    webhookEventField: 'event',
    statusField: 'status',
  },
  
  geradorPix: {
    createPaymentPath: '/v1/charges',
    capturePath: null, // Pix é instantâneo
    refundPath: '/v1/charges/{id}/cancel',
    queryPath: '/v1/charges/{id}',
    webhookEventField: 'event',
  },
  
  moeg: {
    createPaymentPath: '/v1/payments',
    capturePath: '/v1/payments/{id}/capture',
    refundPath: '/v1/payments/{id}/refund',
    queryPath: '/v1/payments/{id}',
  },
} as const;