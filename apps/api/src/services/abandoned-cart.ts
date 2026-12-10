// language: TS, file: apps/api/src/services/abandoned-cart.ts, target: Fastify 5 + drizzle
/**
 * Carrinho abandonado (CAR-06): lembrete de 1h e de 24h, apenas para cliente
 * com conta E newsletter ativa (consentimento registrado), com carimbo por
 * etapa para nunca reenviar. Sem chave de e-mail configurada, nada é
 * carimbado — a varredura tenta de novo quando o Resend existir.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";
import type { Config } from "../config.js";
import { mailConfigured } from "./password-reset.js";
import { sendCustomerAlertEmail } from "./customer-notifications.js";
import { outboxNotify } from "./outbox.js";

const HOUR_MS = 3600_000;

function brl(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

interface CandidateRow {
  cart_id: string;
  customer_id: string;
  name: string;
  email: string;
  updated_at: string;
  items_count: number;
  total_cents: number;
}

export async function runAbandonedCartReminders(
  db: Db,
  config: Config,
  now: Date = new Date(),
): Promise<{ sent1h: number; sent24h: number }> {
  const result = { sent1h: 0, sent24h: 0 };
  if (!mailConfigured(config)) return result;

  const cutoff24h = new Date(now.getTime() - 24 * HOUR_MS);
  const cutoff1h = new Date(now.getTime() - HOUR_MS);

  const res = (await db.execute(sql`
    SELECT
      c.id AS cart_id,
      c.customer_id AS customer_id,
      c.updated_at AS updated_at,
      cu.name AS name,
      cu.email AS email,
      count(ci.id)::int AS items_count,
      coalesce(sum(coalesce(pv.promo_price_cents, pv.price_cents) * ci.quantity), 0)::int AS total_cents
    FROM carts c
    JOIN customers cu ON cu.id = c.customer_id
    JOIN newsletter_subscribers ns ON ns.email = cu.email AND ns.consent = true
    JOIN cart_items ci ON ci.cart_id = c.id
    JOIN product_variants pv ON pv.id = ci.variant_id
    WHERE c.customer_id IS NOT NULL
      AND c.updated_at <= ${cutoff1h.toISOString()}
      AND (c.reminder_1h_at IS NULL OR c.reminder_24h_at IS NULL)
      AND NOT EXISTS (
        SELECT 1 FROM orders o WHERE o.customer_id = c.customer_id AND o.created_at >= c.updated_at
      )
    GROUP BY c.id, cu.id
    ORDER BY c.updated_at ASC
    LIMIT 50
  `)) as unknown as { rows: CandidateRow[] };
  const rows = res.rows ?? [];

  for (const row of rows) {
    const updatedAt = new Date(row.updated_at);
    const bucket24 = updatedAt <= cutoff24h;
    const stampCol = bucket24 ? schema.carts.reminder24hAt : schema.carts.reminder1hAt;
    // Claim atômico: só quem carimba envia (duas instâncias não duplicam).
    const claimed = await db
      .update(schema.carts)
      .set(bucket24 ? { reminder24hAt: now } : { reminder1hAt: now })
      .where(and(eq(schema.carts.id, row.cart_id), isNull(stampCol)))
      .returning();
    if (!claimed.length) continue;

    const subject = bucket24 ? "Última chance: seu carrinho continua esperando" : "Seu carrinho está esperando";
    const text =
      `Ficaram ${row.items_count} ${row.items_count === 1 ? "item" : "itens"} no seu carrinho ` +
      `(${brl(Number(row.total_cents))}). Retome sua compra quando quiser — o estoque é confirmado no servidor ao finalizar.`;
    try {
      await sendCustomerAlertEmail(config, {
        to: row.email,
        name: row.name,
        subject,
        text,
        linkLine: `Retome sua compra: ${config.STORE_URL}/cart`,
      });
      await outboxNotify(db, {
        kind: bucket24 ? "cart.abandoned_24h" : "cart.abandoned_1h",
        title: subject,
        body: `Carrinho ${row.cart_id} · ${row.items_count} itens · ${brl(Number(row.total_cents))} · cliente ${row.email}`,
        severity: "info",
      });
      if (bucket24) result.sent24h += 1;
      else result.sent1h += 1;
    } catch (err) {
      console.error(`[abandoned-cart] falha ao enviar lembrete ${bucket24 ? "24h" : "1h"} do carrinho ${row.cart_id}:`, err);
    }
  }
  return result;
}

/** Varredura periódica (15 min) — mesmo cadência da manutenção de pagamentos.
 *  Roda também no boot: em serverless a instância pode viver menos que o
 *  intervalo, e o cold start é o único momento garantido de varredura. */
export function startAbandonedCartJob(db: Db, config: Config, intervalMs = 15 * 60 * 1000): NodeJS.Timeout {
  const run = () => {
    void runAbandonedCartReminders(db, config).catch((err) => {
      console.error("[abandoned-cart] varredura falhou:", err);
    });
  };
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref?.();
  return timer;
}
