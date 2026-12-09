// language: TS, file: apps/api/src/lib/chargeback-columns.ts, target: Node/Fastify
/**
 * Compatibilidade de esquema para chargebacks: a coluna legada `gateway`
 * (passo 009) não existe no banco de produção atual — o papel de runtime não
 * tem DDL de propósito, então a migração que a criaria ainda não rodou lá.
 * Enquanto ela não existir, leitura e escrita usam o conjunto de colunas que
 * o banco realmente tem, em vez de derrubar a tela de disputas com 500.
 * Cache por processo: quando a migração for aplicada, instâncias novas veem
 * a coluna automaticamente.
 */
import { sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";

export type ChargebackCompat = {
  gateway: boolean;
};

let cache: Promise<ChargebackCompat> | null = null;

export function chargebackCompat(db: Db): Promise<ChargebackCompat> {
  cache ??= (async () => {
    try {
      const res = (await db.execute(
        sql`select column_name from information_schema.columns
            where table_schema = 'public' and table_name = 'chargebacks'
              and column_name = 'gateway'`,
      )) as unknown as { rows?: Array<{ column_name: string }> } | Array<{ column_name: string }>;
      const rows = Array.isArray(res) ? res : (res.rows ?? []);
      return { gateway: rows.length > 0 };
    } catch {
      return { gateway: false };
    }
  })();
  return cache;
}

/** Colunas selecionáveis de chargebacks conforme o esquema vivo no banco. */
export function chargebackSelectCols(compat: ChargebackCompat) {
  return {
    id: schema.chargebacks.id,
    orderId: schema.chargebacks.orderId,
    paymentId: schema.chargebacks.paymentId,
    provider: schema.chargebacks.provider,
    ...(compat.gateway ? { gateway: schema.chargebacks.gateway } : {}),
    providerDisputeId: schema.chargebacks.providerDisputeId,
    status: schema.chargebacks.status,
    amountCents: schema.chargebacks.amountCents,
    reason: schema.chargebacks.reason,
    reasonCode: schema.chargebacks.reasonCode,
    respondBy: schema.chargebacks.respondBy,
    notifiedAt: schema.chargebacks.notifiedAt,
    resolvedAt: schema.chargebacks.resolvedAt,
    createdAt: schema.chargebacks.createdAt,
  };
}
