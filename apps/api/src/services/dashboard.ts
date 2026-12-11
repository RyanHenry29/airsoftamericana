import { and, count, desc, eq, gte, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";

/**
 * Dados do painel "Início".
 *
 * Regra deste arquivo: todo número vem de uma consulta ao banco. Nada de
 * constante de exemplo, nada de faturamento "estimado". Quando a informação
 * ainda não existe (ex.: evento de exceção de transportadora), o campo volta
 * 0 — e a tela mostra 0, não um valor inventado.
 */

/** Status em que o dinheiro já entrou (ou está em disputa, mas foi capturado). */
const PAID_STATUSES = [
  "pagamento_aprovado",
  "separacao",
  "preparando_envio",
  "enviado",
  "entregue",
  "em_disputa",
] as const;

/** Status que mantêm a linha do tempo operacional aberta. */
const OPEN_STATUSES = [
  "aguardando_pagamento",
  "pagamento_em_processamento",
  "em_analise_antifraude",
  "aguardando_revisao_manual",
  "pagamento_aprovado",
  "separacao",
  "preparando_envio",
  "enviado",
] as const;

const STATUS_FILTER = sql`${schema.orders.status} in (${sql.join(
  PAID_STATUSES.map((s) => sql`${s}`),
  sql`, `,
)})`;

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function startOfMonth(date: Date): Date {
  const d = startOfDay(date);
  d.setDate(1);
  return d;
}

function dateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function brlDate(date: Date): { key: string; label: string } {
  return {
    key: dateKey(date),
    label: `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}`,
  };
}

export type DashboardData = Awaited<ReturnType<typeof getDashboard>>;

export async function getDashboard(db: Db, now = new Date()) {
  const todayStart = startOfDay(now);
  const weekStart = new Date(todayStart.getTime() - 6 * DAY_MS);
  const monthStart = startOfMonth(now);
  const seriesStart = new Date(todayStart.getTime() - 29 * DAY_MS);

  const [
    statusRows,
    stockRow,
    lowStockWorst,
    catalogRow,
    paidRecent,
    topProductRows,
    latestRows,
    overdueRow,
    deliveryProblemRow,
    chargebackDueRow,
  ] = await Promise.all([
    db
      .select({ status: schema.orders.status, n: count() })
      .from(schema.orders)
      .groupBy(schema.orders.status),
    db
      .select({
        outOfStock: sql<number>`count(*) filter (where ${schema.inventory.physical} - ${schema.inventory.reserved} <= 0)`,
        lowStock: sql<number>`count(*) filter (where ${schema.inventory.physical} - ${schema.inventory.reserved} > 0
          and ${schema.inventory.physical} - ${schema.inventory.reserved} <= ${schema.inventory.minQuantity})`,
      })
      .from(schema.inventory)
      // EST-04: só produto publicado e variante ativa entram no alerta.
      .innerJoin(schema.productVariants, eq(schema.productVariants.id, schema.inventory.variantId))
      .innerJoin(schema.products, eq(schema.products.id, schema.productVariants.productId))
      .where(and(eq(schema.products.published, true), eq(schema.productVariants.active, true))),
    db
      .select({
        variantId: schema.inventory.variantId,
        sku: schema.productVariants.sku,
        variantName: schema.productVariants.name,
        productName: schema.products.name,
        available: sql<number>`${schema.inventory.physical} - ${schema.inventory.reserved}`,
        minQuantity: schema.inventory.minQuantity,
      })
      .from(schema.inventory)
      .innerJoin(schema.productVariants, eq(schema.productVariants.id, schema.inventory.variantId))
      .innerJoin(schema.products, eq(schema.products.id, schema.productVariants.productId))
      .where(
        and(
          sql`${schema.inventory.physical} - ${schema.inventory.reserved} > 0
            and ${schema.inventory.physical} - ${schema.inventory.reserved} <= ${schema.inventory.minQuantity}`,
          eq(schema.products.published, true),
          eq(schema.productVariants.active, true),
        ),
      )
      .orderBy(sql`${schema.inventory.physical} - ${schema.inventory.reserved} asc`)
      .limit(5),
    db
      .select({
        // SQL cru com nomes de tabela qualificados: interpolar a coluna
        // products.id dentro do subselect vira `"id"` e o Postgres acusa
        // ambiguidade com product_variants.id.
        outOfStockProducts: sql<number>`count(*) filter (where not exists (
          select 1 from product_variants pv
          join inventory inv on inv.variant_id = pv.id
          where pv.product_id = products.id
            and pv.active = true
            and inv.physical - inv.reserved > 0
        ) and exists (
          select 1 from product_variants pv2
          where pv2.product_id = products.id and pv2.active = true
        ))`,
        noImage: sql<number>`count(*) filter (where not exists (
          select 1 from product_images img where img.product_id = products.id
        ))`,
        noDescription: sql<number>`count(*) filter (where coalesce(products.description, '') = ''
          and coalesce(products.short_description, '') = '')`,
        // Mesmo predicado do readiness do produto (getProductReadiness):
        // bloqueado quando NENHUMA variante tem peso — não basta uma variante
        // sem peso existir, senão o cartão não bate com a lista filtrada.
        noWeight: sql<number>`count(*) filter (where not exists (
          select 1 from product_variants pv3
          where pv3.product_id = products.id and pv3.weight_grams > 0
        ))`,
      })
      .from(schema.products)
      .where(eq(schema.products.published, true)),
    db
      .select({
        totalCents: schema.orders.totalCents,
        createdAt: schema.orders.createdAt,
      })
      .from(schema.orders)
      .where(and(STATUS_FILTER, gte(schema.orders.createdAt, seriesStart))),
    db
      .select({
        name: schema.orderItems.name,
        sku: schema.orderItems.sku,
        qty: sql<number>`sum(${schema.orderItems.quantity})`,
        revenueCents: sql<number>`sum(${schema.orderItems.totalCents})`,
      })
      .from(schema.orderItems)
      .innerJoin(schema.orders, eq(schema.orders.id, schema.orderItems.orderId))
      .where(and(STATUS_FILTER, gte(schema.orders.createdAt, seriesStart)))
      .groupBy(schema.orderItems.name, schema.orderItems.sku)
      .orderBy(sql`sum(${schema.orderItems.quantity}) desc`)
      .limit(5),
    db
      .select({
        id: schema.orders.id,
        number: schema.orders.number,
        status: schema.orders.status,
        totalCents: schema.orders.totalCents,
        createdAt: schema.orders.createdAt,
        customerName: schema.customers.name,
      })
      .from(schema.orders)
      .innerJoin(schema.customers, eq(schema.customers.id, schema.orders.customerId))
      .orderBy(desc(schema.orders.createdAt))
      .limit(6),
    db
      // Um pedido reenviado pode ter mais de uma etiqueta; o painel conta
      // pedidos, não etiquetas — senão o cartão mostra 2 e a lista 1 linha.
      .select({ n: sql<number>`count(distinct ${schema.shipments.orderId})` })
      .from(schema.shipments)
      .innerJoin(schema.orders, eq(schema.orders.id, schema.shipments.orderId))
      .where(
        sql`${schema.orders.status} in ('enviado')
          and ${schema.shipments.shippedAt} is not null
          and ${schema.shipments.estimatedDays} is not null
          and ${schema.shipments.shippedAt} + (${schema.shipments.estimatedDays} || ' days')::interval < now()`,
      ),
    db
      // Vários eventos de exceção no mesmo pedido continuam sendo um problema.
      .select({ n: sql<number>`count(distinct ${schema.shipments.orderId})` })
      .from(schema.shippingEvents)
      .innerJoin(schema.shipments, eq(schema.shipments.id, schema.shippingEvents.shipmentId))
      .innerJoin(schema.orders, eq(schema.orders.id, schema.shipments.orderId))
      .where(
        and(
          // Evento antigo de pedido já entregue não é problema "de agora".
          eq(schema.orders.status, "enviado"),
          sql`${schema.shippingEvents.status} in ('exception','problema','failed','delivery_exception')`,
        ),
      ),
    db
      .select({ n: count() })
      .from(schema.chargebacks)
      .where(
        sql`${schema.chargebacks.status} not in ('ganho','perdido','encerrado')
          and ${schema.chargebacks.respondBy} is not null
          and ${schema.chargebacks.respondBy} <= now() + interval '7 days'`,
      ),
  ]);

  const byStatus = new Map(statusRows.map((r) => [r.status, Number(r.n)]));
  const statusCount = (status: string) => byStatus.get(status) ?? 0;

  const sales = { todayCents: 0, todayOrders: 0, weekCents: 0, weekOrders: 0, monthCents: 0, monthOrders: 0 };
  const buckets = new Map<string, { cents: number; orders: number }>();
  for (let i = 0; i < 30; i += 1) {
    const d = new Date(seriesStart.getTime() + i * DAY_MS);
    buckets.set(dateKey(d), { cents: 0, orders: 0 });
  }
  for (const row of paidRecent) {
    const created = new Date(row.createdAt);
    const key = dateKey(created);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.cents += row.totalCents;
      bucket.orders += 1;
    }
    if (created >= todayStart) {
      sales.todayCents += row.totalCents;
      sales.todayOrders += 1;
    }
    if (created >= weekStart) {
      sales.weekCents += row.totalCents;
      sales.weekOrders += 1;
    }
    if (created >= monthStart) {
      sales.monthCents += row.totalCents;
      sales.monthOrders += 1;
    }
  }

  const series = Array.from(buckets.entries()).map(([key, value]) => {
    const [y, m, d] = key.split("-").map(Number);
    return {
      date: key,
      label: brlDate(new Date(y!, (m ?? 1) - 1, d ?? 1)).label,
      cents: value.cents,
      orders: value.orders,
    };
  });

  return {
    generatedAt: now.toISOString(),
    action: {
      // Só aguardando_pagamento: o cartão abre a lista filtrada por esse
      // status — somar pagamento_em_processamento faria número ≠ lista.
      pendingPayment: statusCount("aguardando_pagamento"),
      awaitingSeparation: statusCount("pagamento_aprovado"),
      separating: statusCount("separacao"),
      awaitingShipment: statusCount("preparando_envio"),
      deliveryOverdue: Number(overdueRow[0]?.n ?? 0),
      deliveryProblems: Number(deliveryProblemRow[0]?.n ?? 0),
      chargebacksDueSoon: Number(chargebackDueRow[0]?.n ?? 0),
    },
    funnel: [
      { key: "pagamento_aprovado", label: "Pago", count: statusCount("pagamento_aprovado") },
      { key: "separacao", label: "Em separação", count: statusCount("separacao") },
      { key: "preparando_envio", label: "Preparando envio", count: statusCount("preparando_envio") },
      { key: "enviado", label: "Enviado", count: statusCount("enviado") },
      { key: "entregue", label: "Entregue", count: statusCount("entregue") },
    ],
    sales: {
      ...sales,
      ticketCents: sales.monthOrders > 0 ? Math.round(sales.monthCents / sales.monthOrders) : 0,
      series,
    },
    topProducts: topProductRows.map((r) => ({
      name: r.name,
      sku: r.sku,
      qty: Number(r.qty),
      revenueCents: Number(r.revenueCents),
    })),
    latestOrders: latestRows.map((r) => ({
      id: r.id,
      number: r.number,
      status: r.status,
      totalCents: r.totalCents,
      createdAt: r.createdAt,
      customerName: r.customerName,
    })),
    stock: {
      outOfStockVariants: Number(stockRow[0]?.outOfStock ?? 0),
      lowStockVariants: Number(stockRow[0]?.lowStock ?? 0),
      outOfStockProducts: Number(catalogRow[0]?.outOfStockProducts ?? 0),
      noImage: Number(catalogRow[0]?.noImage ?? 0),
      noDescription: Number(catalogRow[0]?.noDescription ?? 0),
      noWeight: Number(catalogRow[0]?.noWeight ?? 0),
      worst: lowStockWorst.map((r) => ({
        variantId: r.variantId,
        sku: r.sku,
        variantName: r.variantName,
        productName: r.productName,
        available: Number(r.available),
        minQuantity: r.minQuantity,
      })),
    },
  };
}

/** Mantém a lista de status abertos exportada para reuso em jobs futuros. */
export const DASHBOARD_OPEN_STATUSES = OPEN_STATUSES;
