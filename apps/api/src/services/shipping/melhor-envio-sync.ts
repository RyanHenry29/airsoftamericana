// language: TS, file: apps/api/src/services/shipping/melhor-envio-sync.ts, target: Fastify 5
/**
 * Sincroniza o status das etiquetas Melhor Envio em trânsito.
 *
 * Reforço do webhook: cobre entregas em que o webhook se perdeu (5 tentativas
 * × 15 min e some). Uma chamada em lote ao /shipment/tracking cobre todas as
 * etiquetas abertas — só registra timeline quando algo MUDOU.
 *
 * Sem token configurado, é no-op (`configured: false`) — nunca finge sucesso.
 */
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "../../db/index.js";
import { schema } from "../../db/index.js";
import {
  MELHOR_ENVIO_PROVIDER,
  melhorEnvioFromProcessEnv,
  parseTrackingResponse,
  trackShipments,
} from "./melhor-envio.js";
import { applyTrackingUpdate } from "./melhor-envio-webhook.js";

export interface SyncSummary {
  configured: boolean;
  checked: number;
  updated: number;
  delivered: number;
  errors: Array<{ id: string; error: string }>;
}

export async function syncMelhorEnvioInTransit(
  db: Db,
  options: { limit?: number } = {},
): Promise<SyncSummary> {
  const runtime = melhorEnvioFromProcessEnv();
  if (!runtime) return { configured: false, checked: 0, updated: 0, delivered: 0, errors: [] };
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);

  const candidates = await db
    .select()
    .from(schema.shipments)
    .where(
      and(
        eq(schema.shipments.provider, MELHOR_ENVIO_PROVIDER),
        isNotNull(schema.shipments.providerOrderId),
        isNull(schema.shipments.deliveredAt),
      ),
    )
    .limit(limit * 2);
  const open = candidates
    .filter((s) => !["cancelled", "cancelada"].includes((s.externalStatus ?? "").toLowerCase()))
    .slice(0, limit);

  if (open.length === 0) return { configured: true, checked: 0, updated: 0, delivered: 0, errors: [] };

  const raw = await trackShipments(runtime, open.map((s) => s.providerOrderId!));
  const entries = parseTrackingResponse(raw);
  const byId = new Map(entries.map((e) => [e.id, e]));

  let updated = 0;
  let delivered = 0;
  const errors: SyncSummary["errors"] = [];

  for (const shipment of open) {
    const entry = byId.get(shipment.providerOrderId!) ?? (entries.length === 1 ? entries[0] : undefined);
    if (!entry) {
      errors.push({ id: shipment.id, error: "sem_retorno_do_provedor" });
      continue;
    }
    try {
      const { changed } = await db.transaction((tx) =>
        applyTrackingUpdate(tx as unknown as Db, shipment, {
          rawStatus: entry.status,
          trackingCode: entry.tracking,
          trackingUrl: entry.trackingUrl,
          source: "sync",
        }),
      );
      if (changed) {
        updated += 1;
        if ((entry.status ?? "").toLowerCase().includes("delivered")) delivered += 1;
      }
    } catch (e) {
      errors.push({ id: shipment.id, error: e instanceof Error ? e.message : String(e) });
    }
  }

  return { configured: true, checked: open.length, updated, delivered, errors };
}
