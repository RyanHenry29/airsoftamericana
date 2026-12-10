// language: TS, file: apps/api/src/services/shipping/quote.test.ts, target: vitest + PGlite
/**
 * Cotação de frete real (Melhor Envio → Correios) atrás da interface única
 * do checkout: com token, as opções vêm da API do provedor; sem token ou
 * com falha, vale a tabela interna de sempre — a vitrine nunca quebra por
 * frete, e nunca finge preço real sem provedor.
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { getDb, schema, type Db } from "../../db/index.js";
import { migrate } from "../../db/migrate.js";
import { resolveShippingOptions } from "./quote.js";
import type { FetchLike } from "./melhor-envio.js";

let db: Db;

const ORIGIN_ZIP = "13477225";
const INPUT = { zip: "01001000", subtotalCents: 30000, totalWeightGrams: 1500, freeShippingFromCents: 79900 };

function meFetch(payload: unknown, ok = true): FetchLike {
  return vi.fn(async () => ({
    ok,
    status: ok ? 200 : 500,
    text: async () => JSON.stringify(payload),
  })) as unknown as FetchLike;
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
  // UPSERT (não DoNothing): o DB de teste é compartilhado/persistente entre
  // arquivos — outra suíte pode ter gravado "commercial" com outro CEP e o
  // insert ignorado faria a cotação usar a origem errada.
  const commercial = {
    pix_discount_percent: 7,
    installments: 3,
    installment_interest_free: true,
    min_installment_cents: 9000,
    free_shipping_from_cents: 79900,
    shipping_carriers: ["Correios - PAC"],
    whatsapp: "5519999999999",
    email: "loja@t.local",
    address: { street: "Rua da Loja", district: "Centro", city: "Americana", state: "SP", zip: "13477-225" },
    service_hours: "",
    social: { instagram: "", whatsapp: "" },
    announcement: "",
  } as any;
  await db
    .insert(schema.systemSettings)
    .values({ key: "commercial", value: commercial })
    .onConflictDoUpdate({ target: schema.systemSettings.key, set: { value: commercial } });
});

describe("resolveShippingOptions", () => {
  it("sem token do Melhor Envio, usa a tabela interna (PAC/SEDEX/local) sem chamar a rede", async () => {
    const fetchImpl = meFetch([]);
    const quote = await resolveShippingOptions(db, INPUT, { fetchImpl, env: {} });
    expect(quote.source).toBe("fallback-token");
    expect(quote.options.map((o) => o.service)).toEqual(["PAC", "SEDEX", "Entrega local", "Retirar na loja"]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("com token, cota no Melhor Envio e mapeia Correios (preço customizado, prazo, erro filtrado)", async () => {
    const fetchImpl = meFetch([
      { id: 1, name: "PAC", company: { name: "Correios" }, price: "32.90", custom_price: "29.90", custom_delivery_time: 8 },
      { id: 2, name: "SEDEX", company: "Correios", price: 54.9, delivery_time: 3 },
      { id: 3, name: "Ignorar", company: { name: "Correios" }, price: "10.00", error: "CEP não atendido" },
    ]);
    const quote = await resolveShippingOptions(db, INPUT, {
      fetchImpl,
      env: { MELHOR_ENVIO_TOKEN: "tok", MELHOR_ENVIO_ENV: "sandbox" },
    });
    expect(quote.source).toBe("melhor-envio");
    const options = quote.options;
    const pac = options.find((o) => o.service === "PAC");
    const sedex = options.find((o) => o.service === "SEDEX");
    expect(pac).toMatchObject({ carrier: "Correios", priceCents: 2990, days: 8, free: false });
    expect(sedex).toMatchObject({ carrier: "Correios", priceCents: 5490, days: 3 });
    expect(options.some((o) => o.service === "Ignorar")).toBe(false);
    expect(options.some((o) => o.service === "Entrega local")).toBe(true);
    expect(options.at(-1)?.service).toBe("Retirar na loja");

    // Origem é o CEP da loja nas configurações (fonte única), destino o do cliente.
    const [, init] = (fetchImpl as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock.calls[0]!;
    const sentBody = JSON.parse(String(init.body)) as any;
    expect(sentBody.from.postal_code).toBe(ORIGIN_ZIP);
    expect(sentBody.to.postal_code).toBe("01001000");
  });

  it("acima do frete grátis, as opções reais zeram (regra única do settings)", async () => {
    const fetchImpl = meFetch([
      { id: 1, name: "PAC", company: { name: "Correios" }, price: "32,90", custom_delivery_time: 8 },
    ]);
    const { options } = await resolveShippingOptions(
      db,
      { ...INPUT, subtotalCents: 90000 },
      { fetchImpl, env: { MELHOR_ENVIO_TOKEN: "tok", MELHOR_ENVIO_ENV: "sandbox" } },
    );
    expect(options.find((o) => o.service === "PAC")).toMatchObject({ priceCents: 0, free: true });
  });

  it("falha da API do provedor cai para a tabela interna, sem lançar", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNRESET");
    }) as unknown as FetchLike;
    const quote = await resolveShippingOptions(db, INPUT, {
      fetchImpl,
      env: { MELHOR_ENVIO_TOKEN: "tok", MELHOR_ENVIO_ENV: "sandbox" },
    });
    expect(quote.source).toBe("fallback-error");
    expect(quote.detail).toContain("ECONNRESET");
    expect(quote.options.map((o) => o.service)).toEqual(["PAC", "SEDEX", "Entrega local", "Retirar na loja"]);
  });
});
