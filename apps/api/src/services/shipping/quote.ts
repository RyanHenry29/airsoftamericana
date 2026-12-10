// language: TS, file: apps/api/src/services/shipping/quote.ts, target: Fastify API (Node 22)
/**
 * Opções de frete do checkout/cotação: preço REAL quando o Melhor Envio
 * está configurado (token no ambiente) — incluindo os serviços dos
 * Correios (PAC/SEDEX) cotados pela conta do lojista naquela plataforma —
 * e a tabela interna de `shipping.ts` como fallback honesto.
 *
 * A interface é a mesma de `calculateShipping` (ShippingOption[]), então
 * checkout e `/api/shipping/quote` não mudam de contrato: sem token, a
 * vitrine segue cotando pela tabela; com token, cada cotação pergunta ao
 * provedor na hora. A regra de frete grátis continua com uma fonte só
 * (settings) e zera as opções pagas quando o subtotal a atinge.
 *
 * Caminho direto dos Correios (API oficial com contrato/token próprios)
 * entra atrás desta mesma interface quando houver contrato — sem mudar
 * quem chama.
 */
import type { Db } from "../../db/index.js";
import { getCommercialSettings } from "../settings.js";
import { calculateShipping, type ShippingInput, type ShippingOption } from "../shipping.js";
import {
  melhorEnvioFromProcessEnv,
  quoteShipment,
  type FetchLike,
} from "./melhor-envio.js";

export interface ResolveShippingDeps {
  fetchImpl?: FetchLike;
  env?: NodeJS.ProcessEnv;
}

export async function resolveShippingOptions(
  db: Db,
  input: ShippingInput,
  deps: ResolveShippingDeps = {},
): Promise<ShippingOption[]> {
  const fallback = calculateShipping(input);
  const runtime = melhorEnvioFromProcessEnv(deps.env ?? process.env);
  if (!runtime) {
    console.warn("[shipping-quote] sem token do Melhor Envio no ambiente — tabela interna");
    return fallback;
  }

  const settings = await getCommercialSettings(db).catch(() => null);
  const fromZip = (settings?.address?.zip ?? "").replace(/\D/g, "");
  if (fromZip.length !== 8) {
    console.warn(`[shipping-quote] CEP de origem inválido (len=${fromZip.length}) — tabela interna`);
    return fallback;
  }

  try {
    const quoted = await quoteShipment(
      runtime,
      {
        fromPostalCode: fromZip,
        toPostalCode: input.zip,
        volumes: [
          {
            width: 30,
            height: 20,
            length: 40,
            weight: Math.max(0.05, input.totalWeightGrams / 1000),
            insurance: input.subtotalCents / 100,
          },
        ],
      },
      deps.fetchImpl,
    );

    const isFree = input.freeShippingFromCents > 0 && input.subtotalCents >= input.freeShippingFromCents;
    const mapped = quoted
      .filter((o) => !o.error && o.priceCents > 0)
      .map((o) => ({
        carrier: o.company ?? "Melhor Envio",
        service: o.name,
        days: o.deliveryDays,
        priceCents: isFree ? 0 : o.priceCents,
        free: isFree,
      }));
    if (mapped.length === 0) return fallback;

    mapped.sort((a, b) => a.priceCents - b.priceCents);
    const local = fallback.find((o) => o.service === "Entrega local");
    return local ? [...mapped, local] : mapped;
  } catch (e) {
    // Fallback silencioso demais esconde provedor fora do ar: loga o motivo
    // (sem segredo) para o diagnóstico aparecer nos logs da função.
    console.warn(
      "[shipping-quote] cotação real falhou, usando tabela interna:",
      e instanceof Error ? e.message : String(e),
    );
    return fallback;
  }
}
