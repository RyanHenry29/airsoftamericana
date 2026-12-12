// language: TS, file: apps/api/src/services/orders.test.ts, target: vitest
// getOrderDetailForCustomer: pedido do dono + itens com slug e variantes
// ativas do produto (base do ESPIAR/COMPRAR), escopo de cliente e 404.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { eq, gte } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import { checkOrderVolume, getOrderDetailForCustomer, getVolumeUsage } from "./orders.js";

let db: any;

const TAG = `ordtest${Date.now()}`;
const EMAIL_DONO = `${TAG}-dono@test.local`;
const EMAIL_OUTRO = `${TAG}-outro@test.local`;

let donoId: string;
let outroId: string;
let productId: string;
let varianteAtiva: string;
let varianteInativa: string;
let orderId: string;

async function ensureCustomer(email: string, name: string): Promise<string> {
  const rows = await db.select().from(schema.customers).where(eq(schema.customers.email, email));
  if (rows[0]) return rows[0].id;
  const [inserted] = await db
    .insert(schema.customers)
    .values({ name, email, passwordHash: "hash", cpf: "12345678901", phone: "19999999999" })
    .returning();
  return inserted.id;
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

beforeEach(async () => {
  donoId = await ensureCustomer(EMAIL_DONO, "Dono do Pedido");
  outroId = await ensureCustomer(EMAIL_OUTRO, "Outro Cliente");

  let [cat] = await db.select().from(schema.categories).limit(1);
  if (!cat) {
    [cat] = await db
      .insert(schema.categories)
      .values({ name: "Acessórios", slug: `acessorios-${TAG}`, ageRestricted: false, active: true })
      .returning();
  }

  const runId = `${TAG}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  // orders.number é varchar(20) — número curto e único por execução
  const orderNumber = `${Date.now().toString(36).slice(-9)}${Math.random().toString(36).slice(2, 7)}`;

  const [prod] = await db
    .insert(schema.products)
    .values({ name: "Produto Pedido", slug: `${runId}-produto`, categoryId: cat.id, published: true })
    .returning();
  productId = prod.id;

  const variantes = await db
    .insert(schema.productVariants)
    .values([
      { productId, sku: `${runId}-PRETO`, name: "Preto", priceCents: 19900, active: true },
      { productId, sku: `${runId}-VERDE`, name: "Verde", priceCents: 20900, active: true },
      { productId, sku: `${runId}-OFF`, name: "Descontinuada", priceCents: 9900, active: false },
    ])
    .returning();
  varianteAtiva = variantes[0].id;
  varianteInativa = variantes[2].id;

  const [order] = await db
    .insert(schema.orders)
    .values({
      number: orderNumber,
      customerId: donoId,
      subtotalCents: 19900,
      totalCents: 19900,
      addressJson: { city: "Americana", state: "SP" },
    })
    .returning();
  orderId = order.id;

  await db.insert(schema.orderItems).values({
    orderId,
    variantId: varianteAtiva,
    sku: `${runId}-PRETO`,
    name: "Produto Pedido Preto",
    quantity: 1,
    unitPriceCents: 19900,
    totalCents: 19900,
  });
  runSlug = `${runId}-produto`;
  runSkuPreto = `${runId}-PRETO`;
});

let runSlug: string;
let runSkuPreto: string;

describe("getOrderDetailForCustomer", () => {
  it("devolve o pedido do dono com slug do produto e variantes ativas (sem a inativa)", async () => {
    const detail = await getOrderDetailForCustomer(db, { orderId, customerId: donoId });
    expect(detail.order.id).toBe(orderId);
    expect(detail.items).toHaveLength(1);
    const item = detail.items.find((i) => i.variantId === varianteAtiva)!;
    expect(item.productSlug).toBe(runSlug);
    expect(item.variantId).toBe(varianteAtiva);
    // só as duas ativas — a descontinuada não aparece para recomprar
    expect(item.variants.map((v) => v.name).sort()).toEqual(["Preto", "Verde"]);
    expect(item.variants.every((v) => v.id !== varianteInativa)).toBe(true);
    expect(item.variants.find((v) => v.id === varianteAtiva)?.priceCents).toBe(19900);
  });

  it("pedidos de outro cliente lançam 404 (escopo do dono)", async () => {
    await expect(
      getOrderDetailForCustomer(db, { orderId, customerId: outroId }),
    ).rejects.toThrow(/não encontrado/i);
  });

  it("pedido inexistente lança 404", async () => {
    await expect(
      getOrderDetailForCustomer(db, { orderId: "00000000-0000-0000-0000-000000000000", customerId: donoId }),
    ).rejects.toThrow(/não encontrado/i);
  });

  it("item cujo produto saiu do catálogo fica com slug null e variantes vazias", async () => {
    // variante órfã (pedido aponta para variante que não existe mais) simula produto removido
    const tmpSku = `${runSkuPreto}-TMP`;
    await db.insert(schema.orderItems).values({
      orderId,
      variantId: "11111111-1111-4111-8111-111111111111",
      sku: tmpSku,
      name: "Item órfão",
      quantity: 1,
      unitPriceCents: 500,
      totalCents: 500,
    });

    const detail = await getOrderDetailForCustomer(db, { orderId, customerId: donoId });
    const orfao = detail.items.find((i) => i.sku === tmpSku);
    expect(orfao).toBeTruthy();
    expect(orfao!.productSlug).toBeNull();
    expect(orfao!.variants).toEqual([]);
    // o item normal continua com slug — ESPIAR serve para os dois
    expect(detail.items.find((i) => i.variantId === varianteAtiva)!.productSlug).toBe(runSlug);
  });
});

// Limites de volume (substitui o teatro de vitest/volume-test.test.ts, que
// só comparava variáveis locais): cada caso monta a config real em
// order_volume_limits + pedidos reais de hoje e exercita o serviço público
// checkOrderVolume/getVolumeUsage.
describe("checkOrderVolume (limites configuráveis de pedidos)", () => {
  let seq = 0;

  function meioDiaUtcDeHoje(): Date {
    return new Date(`${new Date().toISOString().slice(0, 10)}T12:00:00.000Z`);
  }

  async function seedOrderHoje(opts: { customerId?: string; totalCents?: number; status?: string } = {}): Promise<void> {
    seq += 1;
    const totalCents = opts.totalCents ?? 10000;
    await db.insert(schema.orders).values({
      number: `V${Date.now().toString(36).slice(-9)}${seq.toString(36).padStart(3, "0")}${Math.random().toString(36).slice(2, 6)}`,
      customerId: opts.customerId ?? donoId,
      status: opts.status ?? "aguardando_pagamento",
      subtotalCents: totalCents,
      totalCents,
      addressJson: { city: "Americana", state: "SP" },
      createdAt: meioDiaUtcDeHoje(),
    });
  }

  async function setLimits(opts: {
    maxOrdersPerDay?: number;
    maxRevenuePerDayCents?: number;
    maxOrdersPerCustomerPerDay?: number;
    maxOrderValueCents?: number;
    actionWhenExceeded?: string;
    enabled?: boolean;
  }): Promise<void> {
    await db.insert(schema.orderVolumeLimits).values({
      maxOrdersPerDay: 0,
      maxRevenuePerDayCents: 0,
      maxOrdersPerCustomerPerDay: 0,
      maxOrderValueCents: 0,
      actionWhenExceeded: "bloquear_checkout",
      enabled: true,
      ...opts,
    });
  }

  beforeEach(async () => {
    // getVolumeUsage agrega TODOS os pedidos de hoje (banco PGlite é
    // compartilhado/persistente entre arquivos): tira os pré-existentes de
    // hoje para não poluírem as contagens — sem apagar linhas (FKs de
    // payments/shipments de outras suítes ficariam órfãs).
    const inicioDeHoje = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
    const ontemAoMeioDia = new Date(meioDiaUtcDeHoje().getTime() - 24 * 60 * 60 * 1000);
    await db
      .update(schema.orders)
      .set({ createdAt: ontemAoMeioDia })
      .where(gte(schema.orders.createdAt, inicioDeHoje));
    await db.delete(schema.orderVolumeLimits);
  });

  // O PGlite de teste é compartilhado entre arquivos (execução sequencial):
  // sem isto, a config do último caso (revisao_manual) vaza para
  // checkout/fraude das outras suítes. Os agregados são globais (receita do
  // dia), por isso o beforeEach move TODOS os pedidos de hoje — escopar por
  // cliente quebraria as contagens absolutas destes casos.
  afterAll(async () => {
    await db.delete(schema.orderVolumeLimits);
  });

  it("sem nenhuma config: defaults desligados e qualquer pedido é liberado", async () => {
    await seedOrderHoje();
    await seedOrderHoje();

    const usage = await getVolumeUsage(db);
    expect(usage.limits).toEqual({
      maxOrdersPerDay: 0,
      maxRevenuePerDayCents: 0,
      maxOrdersPerCustomerPerDay: 0,
      maxOrderValueCents: 0,
      actionWhenExceeded: "bloquear_checkout",
      enabled: false,
    });
    await expect(
      checkOrderVolume(db, { customerId: donoId, totalCents: 999_999_999 }),
    ).resolves.toEqual({ allowed: true, requiresReview: false });
  });

  it("config desabilitada libera mesmo com limites restritivos", async () => {
    await setLimits({ enabled: false, maxOrderValueCents: 1, maxOrdersPerDay: 1 });

    await expect(
      checkOrderVolume(db, { customerId: donoId, totalCents: 10000 }),
    ).resolves.toEqual({ allowed: true, requiresReview: false });
  });

  it("valor máximo por pedido: acima do teto bloqueia checkout, no teto libera", async () => {
    await setLimits({ maxOrderValueCents: 500000 }); // R$ 5.000,00

    const acima = await checkOrderVolume(db, { customerId: donoId, totalCents: 500001 });
    expect(acima.allowed).toBe(false);
    expect(acima.requiresReview).toBe(false);
    expect(acima.reason).toMatch(/Valor do pedido acima do limite/);

    await expect(
      checkOrderVolume(db, { customerId: donoId, totalCents: 500000 }),
    ).resolves.toEqual({ allowed: true, requiresReview: false });
  });

  it("cota diária de pedidos atingida nega; pedido cancelado não conta", async () => {
    await setLimits({ maxOrdersPerDay: 2 });

    await seedOrderHoje();
    await expect(
      checkOrderVolume(db, { customerId: donoId, totalCents: 1000 }),
    ).resolves.toEqual({ allowed: true, requiresReview: false });

    await seedOrderHoje({ status: "cancelado", totalCents: 777777 });
    expect((await getVolumeUsage(db)).ordersToday).toBe(1);

    await seedOrderHoje();
    const atingida = await checkOrderVolume(db, { customerId: donoId, totalCents: 1000 });
    expect(atingida.allowed).toBe(false);
    expect(atingida.requiresReview).toBe(false);
    expect(atingida.reason).toMatch(/Cota diária de pedidos atingida \(2\/2\)/);
  });

  it("faturamento diário: candidato que ultrapassa a soma já faturada é negado; cancelado fica fora da soma", async () => {
    await setLimits({ maxRevenuePerDayCents: 100000 }); // R$ 1.000,00/dia

    await seedOrderHoje({ totalCents: 30000 });
    await seedOrderHoje({ customerId: outroId, totalCents: 30000 });
    await seedOrderHoje({ status: "cancelado", totalCents: 999999 });

    const usage = await getVolumeUsage(db);
    expect(usage.revenueTodayCents).toBe(60000);
    expect(usage.ordersToday).toBe(2);

    // 60000 + 40000 = 100000 → não ultrapassa (regra é `>`)
    await expect(
      checkOrderVolume(db, { customerId: donoId, totalCents: 40000 }),
    ).resolves.toEqual({ allowed: true, requiresReview: false });

    const estoura = await checkOrderVolume(db, { customerId: donoId, totalCents: 40001 });
    expect(estoura.allowed).toBe(false);
    expect(estoura.requiresReview).toBe(false);
    expect(estoura.reason).toMatch(/Cota diária de faturamento seria ultrapassada/);
  });

  it("limite de pedidos por cliente no dia nega só aquele cliente", async () => {
    await setLimits({ maxOrdersPerCustomerPerDay: 1 });

    await seedOrderHoje();

    const doDono = await checkOrderVolume(db, { customerId: donoId, totalCents: 1000 });
    expect(doDono.allowed).toBe(false);
    expect(doDono.reason).toMatch(/Limite de pedidos por cliente no dia \(1\/1\)/);

    await expect(
      checkOrderVolume(db, { customerId: outroId, totalCents: 1000 }),
    ).resolves.toEqual({ allowed: true, requiresReview: false });
  });

  it("configurável: actionWhenExceeded=revisao_manual libera com requiresReview em vez de bloquear", async () => {
    await setLimits({ maxOrderValueCents: 10000, actionWhenExceeded: "revisao_manual" });

    const resultado = await checkOrderVolume(db, { customerId: donoId, totalCents: 10001 });
    expect(resultado.allowed).toBe(true);
    expect(resultado.requiresReview).toBe(true);
    expect(resultado.reason).toMatch(/Valor do pedido acima do limite/);
  });
});
