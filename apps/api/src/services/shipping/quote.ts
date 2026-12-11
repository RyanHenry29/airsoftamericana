// language: TS, file: apps/api/src/services/shipping/quote.ts, target: Fastify API (Node 22)
/**
 * Opções de frete do checkout/cotação: preço REAL quando o Melhor Envio
 * está configurado (token no ambiente) — incluindo os serviços dos
 * Correios (PAC/SEDEX) cotados pela conta do lojista naquela plataforma —
 * e a tabela interna de `shipping.ts` como fallback honesto.
 *
 * O resultado carrega a FONTE da cotação (`melhor-envio` ou o motivo do
 * fallback): quem opera vê na resposta/log por que está na tabela, em vez
 * de um fallback silencioso. Sem token, a vitrine segue cotando pela
 * tabela; com token, cada cotação pergunta ao provedor na hora. A regra
 * de frete grátis continua com uma fonte só (settings) e zera as opções
 * pagas quando o subtotal a atinge.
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

export type ShippingQuoteSource =
  | "melhor-envio"
  | "fallback-token"
  | "fallback-origin"
  | "fallback-empty"
  | "fallback-error";

export interface ShippingQuoteResult {
  options: ShippingOption[];
  source: ShippingQuoteSource;
  /** Motivo legível do fallback (sem segredo) — só quando source != melhor-envio. */
  detail?: string;
}

export async function resolveShippingOptions(
  db: Db,
  input: ShippingInput,
  deps: ResolveShippingDeps = {},
): Promise<ShippingQuoteResult> {
  const settings = await getCommercialSettings(db).catch(() => null);
  const handlingDays = Math.max(0, Math.floor(settings?.handling_days ?? 0));
  // FRE-04: retirada na loja — opção própria, gratuita, sempre presente.
  const pickup: ShippingOption = { carrier: "Loja", service: "Retirar na loja", days: handlingDays, priceCents: 0, free: true };
  const fallback = [...calculateShipping({ ...input, handlingDays }), pickup];
  const runtime = melhorEnvioFromProcessEnv(deps.env ?? process.env);
  if (!runtime) {
    console.warn("[shipping-quote] sem token do Melhor Envio no ambiente — tabela interna");
    return { options: fallback, source: "fallback-token" };
  }
  const fromZip = (settings?.address?.zip ?? "").replace(/\D/g, "");
  if (fromZip.length !== 8) {
    const detail = `[shipping-quote] CEP de origem inválido (len=${fromZip.length}) — tabela interna`;
    console.warn(detail);
    return { options: fallback, source: "fallback-origin", detail };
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
        days: o.deliveryDays + handlingDays,
        priceCents: isFree ? 0 : o.priceCents,
        free: isFree,
      }));
    if (mapped.length === 0) {
      return { options: fallback, source: "fallback-empty", detail: "provedor não retornou opção válida" };
    }

    mapped.sort((a, b) => a.priceCents - b.priceCents);
    const local = fallback.find((o) => o.service === "Entrega local");
    return { options: [...mapped, ...(local ? [local] : []), pickup], source: "melhor-envio" };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.warn("[shipping-quote] cotação real falhou, usando tabela interna:", message);
    return { options: fallback, source: "fallback-error", detail: message.slice(0, 200) };
  }
}
