"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { adminJson, messageOf } from "../../../lib/api";
import { useGateRedirect } from "../../../lib/useGate";

type Report = {
  generatedAt: string;
  timezone: string;
  period: { from: string; to: string };
  sales: {
    grossCents: number;
    discountCents: number;
    shippingCents: number;
    refundCents: number;
    netCents: number;
    orderCount: number;
    averageTicketCents: number;
    daily: Array<{ date: string; cents: number; orders: number }>;
    byPaymentMethod: Array<{ method: string; orders: number; cents: number }>;
  };
  topProducts: Array<{ name: string; sku: string; qty: number; revenueCents: number }>;
  stock: {
    outOfStockVariants: number;
    lowStockVariants: number;
    deadStockDays: number;
    deadStockCount: number;
    deadStock: Array<{ sku: string; variant: string; product: string; available: number; lastSoldAt: string | null }>;
  };
  content: {
    published: number;
    noImage: number;
    noDescription: number;
    noWeight: number;
    sample: Array<{ name: string; slug: string; missing: string[] }>;
  };
  margin: null | {
    revenueCents: number;
    coveredRevenueCents: number;
    costCents: number;
    marginCents: number;
    marginPercent: number | null;
    itemsWithoutCost: number;
  };
  abandonedCarts?: {
    count: number;
    valueCents: number;
    reminded1h: number;
    reminded24h: number;
    recent: Array<{
      cartId: string;
      customerName: string;
      customerEmail: string;
      itemsCount: number;
      totalCents: number;
      updatedAt: string | null;
      reminder1hAt: string | null;
      reminder24hAt: string | null;
    }>;
  };
};

function brl(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** YYYY-MM-DD de hoje no fuso de São Paulo (o mesmo que a API usa). */
function todaySp(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function shiftDays(key: string, days: number): string {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function brDate(key: string): string {
  const [y, m, d] = key.split("-");
  return `${d}/${m}/${y}`;
}

/** Célula CSV: escapa aspas/separador/quebra de linha (Excel pt-BR usa ';'). */
function csvCell(value: string | number | null | undefined): string {
  const s = value == null ? "" : String(value);
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(filename: string, rows: Array<Array<string | number | null | undefined>>): void {
  const csv = rows.map((row) => row.map(csvCell).join(";")).join("\r\n");
  // BOM: Excel no Windows lê acentos corretamente.
  const blob = new Blob([`\ufeff${csv}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function when(value: string | null): string {
  if (!value) return "nunca";
  return new Date(value).toLocaleDateString("pt-BR");
}

const METHOD_LABEL: Record<string, string> = {
  pix: "PIX",
  cartao: "Cartão",
  boleto: "Boleto",
  "não informado": "Não informado",
};

export default function ReportsPage() {
  const today = todaySp();
  const [period, setPeriod] = useState({ from: shiftDays(today, -29), to: today });
  const [applied, setApplied] = useState({ from: shiftDays(today, -29), to: today });
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  useGateRedirect(failure);

  const load = useCallback(async (from: string, to: string) => {
    setLoading(true);
    try {
      const json = await adminJson<Report>(
        `/api/admin/reports/overview?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      );
      setData(json);
      setFailure(null);
      setError("");
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao carregar os relatórios."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(applied.from, applied.to);
  }, [applied, load]);

  function apply() {
    if (loading) return;
    if (period.from > period.to) {
      setError("A data inicial não pode ser depois da final.");
      return;
    }
    setApplied(period);
  }

  function preset(days: number) {
    if (loading) return;
    const next = { from: shiftDays(today, -(days - 1)), to: today };
    setPeriod(next);
    setApplied(next);
  }

  const maxDay = data ? Math.max(1, ...data.sales.daily.map((d) => d.cents)) : 1;
  const daysWithSales = data?.sales.daily.filter((d) => d.orders > 0) ?? [];

  return (
    <main className="px-6 pb-24">
      <div className="admin-section-head">
        <div>
          <span className="admin-section-head__kicker">Análises</span>
          <h1 className="admin-section-head__title">Relatórios</h1>
          <p className="admin-section-head__subtitle">
            Vendas, produtos mais vendidos, estoque parado, conteúdo incompleto e margem. Tudo lido do banco.
          </p>
        </div>
      </div>

      <form
        className="admin-form flex flex-wrap items-end gap-4 mb-8"
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <div className="field">
          <label htmlFor="rep-from">De</label>
          <input id="rep-from" className="input" type="date" max={today} disabled={loading} value={period.from} onChange={(e) => setPeriod({ ...period, from: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="rep-to">Até</label>
          <input id="rep-to" className="input" type="date" max={today} disabled={loading} value={period.to} onChange={(e) => setPeriod({ ...period, to: e.target.value })} />
        </div>
        <button type="submit" className="btn-primary px-6 py-2" disabled={loading}>
          {loading ? "Carregando..." : "Aplicar período"}
        </button>
        <button
          type="button"
          className="btn-secondary px-4 py-2"
          disabled={!data || loading}
          onClick={() => {
            if (!data) return;
            const rows: Array<Array<string | number | null>> = [
              [`Relatório Airsoft Americana`],
              [`Período`, `${data.period.from} a ${data.period.to}`, `Fuso`, data.timezone],
              [],
              ["VENDAS"],
              ["Métrica", "Valor (centavos)"],
              ["Faturamento bruto", data.sales.grossCents],
              ["Descontos", data.sales.discountCents],
              ["Frete cobrado", data.sales.shippingCents],
              ["Reembolsos", data.sales.refundCents],
              ["Líquido", data.sales.netCents],
              ["Pedidos pagos", data.sales.orderCount],
              ["Ticket médio", data.sales.averageTicketCents],
              [],
              ["POR DIA"],
              ["Data", "Pedidos", "Valor (centavos)"],
              ...data.sales.daily.map((d) => [d.date, d.orders, d.cents]),
              [],
              ["POR MEIO DE PAGAMENTO"],
              ["Meio", "Pedidos", "Valor (centavos)"],
              ...data.sales.byPaymentMethod.map((m) => [m.method, m.orders, m.cents]),
              [],
              ["PRODUTOS MAIS VENDIDOS"],
              ["Produto", "SKU", "Unidades", "Receita (centavos)"],
              ...data.topProducts.map((p) => [p.name, p.sku, p.qty, p.revenueCents]),
              [],
              ["ESTOQUE PARADO (90+ dias)"],
              ["Produto", "Variante", "SKU", "Disponível", "Última venda"],
              ...data.stock.deadStock.map((d) => [d.product, d.variant, d.sku, d.available, d.lastSoldAt ?? "nunca"]),
              [],
              ["CARRINHOS ABANDONADOS (parados há 1h+, sem pedido depois)"],
              ["Cliente", "E-mail", "Itens", "Valor (centavos)", "Parado desde", "Lembrete 1h", "Lembrete 24h"],
              ...(data.abandonedCarts?.recent ?? []).map((c) => [
                c.customerName,
                c.customerEmail,
                c.itemsCount,
                c.totalCents,
                c.updatedAt ?? "",
                c.reminder1hAt ?? "",
                c.reminder24hAt ?? "",
              ]),
              [],
              ["CONTEÚDO"],
              ["Publicados", data.content.published],
              ["Sem foto", data.content.noImage],
              ["Sem descrição", data.content.noDescription],
              ["Sem peso", data.content.noWeight],
            ];
            if (data.margin) {
              rows.push(
                [],
                ["MARGEM"],
                ["Receita coberta (centavos)", data.margin.coveredRevenueCents],
                ["Custo (centavos)", data.margin.costCents],
                ["Margem (centavos)", data.margin.marginCents],
                ["Margem (%)", data.margin.marginPercent ?? ""],
                ["Itens sem custo", data.margin.itemsWithoutCost],
              );
            }
            downloadCsv(`relatorio-${data.period.from}-a-${data.period.to}.csv`, rows);
          }}
        >
          Exportar CSV
        </button>
        <div className="flex gap-2">
          {[7, 30, 90].map((days) => (
            <button key={days} type="button" className="btn-secondary px-4 py-2" disabled={loading} onClick={() => preset(days)}>
              {days} dias
            </button>
          ))}
        </div>
      </form>

      {error ? (
        <p className="admin-notice admin-notice--err" role="alert">
          {error}{" "}
          <button type="button" className="underline font-bold" disabled={loading} onClick={() => void load(applied.from, applied.to)}>
            Tentar de novo
          </button>
        </p>
      ) : null}

      {loading && !data ? (
        <div className="grid grid-cols-1 gap-4" role="status" aria-busy="true" aria-label="Carregando relatórios">
          <div className="h-24 bg-[#0a0a0a] border border-[#111]" />
          <div className="h-40 bg-[#0a0a0a] border border-[#111]" />
          <div className="h-40 bg-[#0a0a0a] border border-[#111]" />
        </div>
      ) : data ? (
        <>
          <p className="font-mono text-xs text-muted-foreground mb-6">
            Período {brDate(data.period.from)} a {brDate(data.period.to)} · fuso {data.timezone} · atualizado às{" "}
            {new Date(data.generatedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
          </p>

          {/* ---------------------------------------------------------- Vendas */}
          <section aria-labelledby="rep-vendas" className="mb-12">
            <h2 id="rep-vendas" className="admin-section-head__kicker" style={{ display: "block", marginBottom: "0.5rem" }}>
              Vendas do período
            </h2>
            <div className="admin-grid">
              <div className="admin-card">
                <span className="admin-card__kicker">Faturamento bruto</span>
                <div className="admin-card__value">{brl(data.sales.grossCents)}</div>
                <span className="admin-card__sub">{data.sales.orderCount} pedido(s) pagos</span>
              </div>
              <div className="admin-card">
                <span className="admin-card__kicker">Líquido (bruto − reembolsos)</span>
                <div className="admin-card__value">{brl(data.sales.netCents)}</div>
                <span className="admin-card__sub">reembolsos: {brl(data.sales.refundCents)}</span>
              </div>
              <div className="admin-card">
                <span className="admin-card__kicker">Ticket médio</span>
                <div className="admin-card__value">{brl(data.sales.averageTicketCents)}</div>
                <span className="admin-card__sub">por pedido pago</span>
              </div>
              <div className="admin-card">
                <span className="admin-card__kicker">Descontos</span>
                <div className="admin-card__value">{brl(data.sales.discountCents)}</div>
                <span className="admin-card__sub">cupons e promoções</span>
              </div>
              <div className="admin-card">
                <span className="admin-card__kicker">Frete cobrado</span>
                <div className="admin-card__value">{brl(data.sales.shippingCents)}</div>
                <span className="admin-card__sub">receita de frete</span>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 mt-6">
              <div>
                <h3 className="font-mono text-xs uppercase text-muted-foreground mb-3">Por dia</h3>
                {daysWithSales.length === 0 ? (
                  <div className="admin-empty">
                    <p className="admin-empty__text">Nenhuma venda paga no período.</p>
                  </div>
                ) : (
                  <>
                    <ul className="list-none">
                      {daysWithSales.map((day) => (
                        <li key={day.date} className="flex items-center gap-3 mb-1">
                          <span className="font-mono text-[0.7rem] text-muted-foreground w-16">{brDate(day.date).slice(0, 5)}</span>
                          <span className="flex-1 h-2 bg-[#111]" aria-hidden="true">
                            <span className="block h-2 bg-[#8bcf16]" style={{ width: `${Math.max(2, Math.round((day.cents / maxDay) * 100))}%` }} />
                          </span>
                          <span className="font-mono text-xs text-white w-24 text-right">{brl(day.cents)}</span>
                          <span className="font-mono text-[0.7rem] text-muted-foreground w-10 text-right">{day.orders} p.</span>
                        </li>
                      ))}
                    </ul>
                    <p className="font-mono text-[0.7rem] text-muted-foreground mt-2">
                      {data.sales.daily.length - daysWithSales.length} dia(s) sem venda no período.
                    </p>
                  </>
                )}
              </div>

              <div>
                <h3 className="font-mono text-xs uppercase text-muted-foreground mb-3">Por meio de pagamento</h3>
                {data.sales.byPaymentMethod.length === 0 ? (
                  <div className="admin-empty">
                    <p className="admin-empty__text">Nenhum pagamento no período.</p>
                  </div>
                ) : (
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Meio</th>
                          <th>Pedidos</th>
                          <th>Valor</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.sales.byPaymentMethod.map((m) => (
                          <tr key={m.method}>
                            <td className="font-mono text-sm text-white">{METHOD_LABEL[m.method] ?? m.method}</td>
                            <td className="font-mono text-sm text-muted-foreground">{m.orders}</td>
                            <td className="font-mono text-sm text-white">{brl(m.cents)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* --------------------------------------------------- Top produtos */}
          <section aria-labelledby="rep-top" className="mb-12">
            <h2 id="rep-top" className="admin-section-head__kicker" style={{ display: "block", marginBottom: "0.5rem" }}>
              Produtos mais vendidos no período
            </h2>
            {data.topProducts.length === 0 ? (
              <div className="admin-empty">
                <p className="admin-empty__text">Nenhum item vendido no período.</p>
              </div>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Produto</th>
                      <th>SKU</th>
                      <th>Unidades</th>
                      <th>Receita</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.topProducts.map((p, i) => (
                      <tr key={`${p.sku}-${i}`}>
                        <td className="font-mono text-sm text-muted-foreground">{i + 1}</td>
                        <td className="font-mono text-sm text-white">{p.name}</td>
                        <td className="font-mono text-xs text-muted-foreground">{p.sku}</td>
                        <td className="font-mono text-sm text-white">{p.qty}</td>
                        <td className="font-mono text-sm text-[#8bcf16]">{brl(p.revenueCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* ---------------------------------------------------------- Margem */}
          {data.margin ? (
            <section aria-labelledby="rep-margem" className="mb-12">
              <h2 id="rep-margem" className="admin-section-head__kicker" style={{ display: "block", marginBottom: "0.5rem" }}>
                Margem do período (com custo cadastrado)
              </h2>
              <div className="admin-grid">
                <div className="admin-card">
                  <span className="admin-card__kicker">Receita com custo conhecido</span>
                  <div className="admin-card__value">{brl(data.margin.coveredRevenueCents)}</div>
                  <span className="admin-card__sub">de {brl(data.margin.revenueCents)} vendidos</span>
                </div>
                <div className="admin-card">
                  <span className="admin-card__kicker">Custo</span>
                  <div className="admin-card__value">{brl(data.margin.costCents)}</div>
                  <span className="admin-card__sub">custo × quantidade vendida</span>
                </div>
                <div className="admin-card">
                  <span className="admin-card__kicker">Margem</span>
                  <div className="admin-card__value">{brl(data.margin.marginCents)}</div>
                  <span className="admin-card__sub">
                    {data.margin.marginPercent != null ? `${data.margin.marginPercent}% sobre a receita coberta` : "sem receita coberta"}
                  </span>
                </div>
                <div className="admin-card">
                  <span className="admin-card__kicker">Itens sem custo</span>
                  <div className="admin-card__value">{data.margin.itemsWithoutCost}</div>
                  <span className="admin-card__sub">linhas vendidas sem custo cadastrado</span>
                </div>
              </div>
              <p className="font-mono text-[0.7rem] text-muted-foreground mt-3">
                A margem considera só itens com custo cadastrado na variante. Custo ausente não é tratado como zero.
              </p>
            </section>
          ) : null}

          {/* --------------------------------------------------------- Estoque */}
          <section aria-labelledby="rep-estoque" className="mb-12">
            <h2 id="rep-estoque" className="admin-section-head__kicker" style={{ display: "block", marginBottom: "0.5rem" }}>
              Estoque
            </h2>
            <div className="admin-grid mb-6">
              <div className="admin-card">
                <span className="admin-card__kicker">Esgotados</span>
                <div className="admin-card__value">{data.stock.outOfStockVariants}</div>
                <span className="admin-card__sub">
                  <Link href="/inventory?filter=out-of-stock" className="underline">ver lista</Link>
                </span>
              </div>
              <div className="admin-card">
                <span className="admin-card__kicker">No mínimo ou abaixo</span>
                <div className="admin-card__value">{data.stock.lowStockVariants}</div>
                <span className="admin-card__sub">
                  <Link href="/inventory?filter=low-stock" className="underline">ver lista</Link>
                </span>
              </div>
              <div className="admin-card">
                <span className="admin-card__kicker">Parados há {data.stock.deadStockDays}+ dias</span>
                <div className="admin-card__value">{data.stock.deadStockCount}</div>
                <span className="admin-card__sub">com estoque disponível e sem venda recente</span>
              </div>
            </div>

            <h3 className="font-mono text-xs uppercase text-muted-foreground mb-3">Estoque parado (top {data.stock.deadStock.length})</h3>
            {data.stock.deadStock.length === 0 ? (
              <div className="admin-empty">
                <p className="admin-empty__text">Nenhuma variante com estoque parado há {data.stock.deadStockDays} dias.</p>
              </div>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Produto</th>
                      <th>SKU</th>
                      <th>Disponível</th>
                      <th>Última venda</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.stock.deadStock.map((d) => (
                      <tr key={d.sku}>
                        <td className="font-mono text-sm text-white">
                          {d.product}
                          <span className="block text-xs text-muted-foreground">{d.variant}</span>
                        </td>
                        <td className="font-mono text-xs text-muted-foreground">{d.sku}</td>
                        <td className="font-mono text-sm text-[#fbbf24]">{d.available}</td>
                        <td className="font-mono text-xs text-muted-foreground">{when(d.lastSoldAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* ------------------------------------------------ Carrinhos abandonados */}
          {data.abandonedCarts ? (
            <section aria-labelledby="rep-abandonados" className="mb-12">
              <h2 id="rep-abandonados" className="admin-section-head__kicker" style={{ display: "block", marginBottom: "0.5rem" }}>
                Carrinhos abandonados
              </h2>
              <div className="admin-grid mb-6">
                <div className="admin-card">
                  <span className="admin-card__kicker">Abandonados agora</span>
                  <div className="admin-card__value">{data.abandonedCarts.count}</div>
                  <span className="admin-card__sub">com itens, parados há 1h+ e sem pedido desde então</span>
                </div>
                <div className="admin-card">
                  <span className="admin-card__kicker">Valor em aberto</span>
                  <div className="admin-card__value">{brl(data.abandonedCarts.valueCents)}</div>
                  <span className="admin-card__sub">soma dos carrinhos abandonados</span>
                </div>
                <div className="admin-card">
                  <span className="admin-card__kicker">Lembrete 1h enviado</span>
                  <div className="admin-card__value">{data.abandonedCarts.reminded1h}</div>
                  <span className="admin-card__sub">clientes com newsletter ativa</span>
                </div>
                <div className="admin-card">
                  <span className="admin-card__kicker">Lembrete 24h enviado</span>
                  <div className="admin-card__value">{data.abandonedCarts.reminded24h}</div>
                  <span className="admin-card__sub">segunda tentativa registrada</span>
                </div>
              </div>

              {data.abandonedCarts.recent.length === 0 ? (
                <div className="admin-empty">
                  <p className="admin-empty__text">Nenhum carrinho abandonado no momento.</p>
                </div>
              ) : (
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Cliente</th>
                        <th>Itens</th>
                        <th>Valor</th>
                        <th>Parado desde</th>
                        <th>Lembretes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.abandonedCarts.recent.map((c) => (
                        <tr key={c.cartId}>
                          <td className="font-mono text-sm text-white">
                            {c.customerName}
                            <span className="block text-xs text-muted-foreground">{c.customerEmail}</span>
                          </td>
                          <td className="font-mono text-sm text-white">{c.itemsCount}</td>
                          <td className="font-mono text-sm text-[#fbbf24]">{brl(c.totalCents)}</td>
                          <td className="font-mono text-xs text-muted-foreground">{when(c.updatedAt)}</td>
                          <td className="font-mono text-xs text-muted-foreground">
                            1h: {c.reminder1hAt ? "enviado" : "—"} · 24h: {c.reminder24hAt ? "enviado" : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : null}

          {/* -------------------------------------------------------- Conteúdo */}
          <section aria-labelledby="rep-conteudo">
            <h2 id="rep-conteudo" className="admin-section-head__kicker" style={{ display: "block", marginBottom: "0.5rem" }}>
              Conteúdo do catálogo publicado
            </h2>
            <div className="admin-grid mb-6">
              <div className="admin-card">
                <span className="admin-card__kicker">Publicados</span>
                <div className="admin-card__value">{data.content.published}</div>
                <span className="admin-card__sub">produtos ativos na loja</span>
              </div>
              <div className="admin-card">
                <span className="admin-card__kicker">Sem foto</span>
                <div className="admin-card__value">{data.content.noImage}</div>
                <span className="admin-card__sub">
                  <Link href="/products?ready=noimage" className="underline">corrigir</Link>
                </span>
              </div>
              <div className="admin-card">
                <span className="admin-card__kicker">Sem descrição</span>
                <div className="admin-card__value">{data.content.noDescription}</div>
                <span className="admin-card__sub">
                  <Link href="/products?ready=blocked" className="underline">ver bloqueados</Link>
                </span>
              </div>
              <div className="admin-card">
                <span className="admin-card__kicker">Sem peso</span>
                <div className="admin-card__value">{data.content.noWeight}</div>
                <span className="admin-card__sub">variantes sem peso travam frete</span>
              </div>
            </div>

            {data.content.sample.length > 0 ? (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Produto</th>
                      <th>Falta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.content.sample.map((p) => (
                      <tr key={p.slug}>
                        <td className="font-mono text-sm text-white">{p.name}</td>
                        <td className="font-mono text-xs text-[#fbbf24]">{p.missing.join(" · ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="admin-empty">
                <p className="admin-empty__text">Todo produto publicado tem foto, descrição e peso.</p>
              </div>
            )}
          </section>
        </>
      ) : null}
    </main>
  );
}
