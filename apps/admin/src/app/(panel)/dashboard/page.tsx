"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { adminJson, messageOf } from "../../../lib/api";
import { useGateRedirect } from "../../../lib/useGate";

type Dashboard = {
  generatedAt: string;
  action: {
    pendingPayment: number;
    awaitingSeparation: number;
    separating: number;
    awaitingShipment: number;
    deliveryOverdue: number;
    deliveryProblems: number;
    chargebacksDueSoon: number;
  };
  funnel: Array<{ key: string; label: string; count: number }>;
  sales: {
    todayCents: number;
    todayOrders: number;
    weekCents: number;
    weekOrders: number;
    monthCents: number;
    monthOrders: number;
    ticketCents: number;
    series: Array<{ date: string; label: string; cents: number; orders: number }>;
  };
  topProducts: Array<{ name: string; sku: string; qty: number; revenueCents: number }>;
  latestOrders: Array<{
    id: string;
    number: string;
    status: string;
    totalCents: number;
    createdAt: string;
    customerName: string;
  }>;
  stock: {
    outOfStockVariants: number;
    lowStockVariants: number;
    noImage: number;
    noDescription: number;
    noWeight: number;
    worst: Array<{
      variantId: string;
      sku: string;
      variantName: string;
      productName: string;
      available: number;
      minQuantity: number;
    }>;
  };
};

const STATUS_LABEL: Record<string, string> = {
  aguardando_pagamento: "Aguardando pagamento",
  pagamento_em_processamento: "Pagamento em processamento",
  em_analise_antifraude: "Em análise de segurança",
  aguardando_revisao_manual: "Aguardando revisão",
  pagamento_aprovado: "Pago",
  separacao: "Em separação",
  preparando_envio: "Preparando envio",
  enviado: "Enviado",
  entregue: "Entregue",
  cancelado: "Cancelado",
  reembolsado: "Reembolsado",
  em_disputa: "Em disputa",
  chargeback_recebido: "Chargeback recebido",
};

function brl(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function statusLabel(status: string) {
  return STATUS_LABEL[status] ?? status.replace(/_/g, " ");
}

function when(value: string) {
  try {
    return new Date(value).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return value;
  }
}

export default function DashboardPage() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  useGateRedirect(failure);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const json = await adminJson<Dashboard>("/api/admin/dashboard");
      setData(json);
      setFailure(null);
      setError("");
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Não foi possível carregar o painel."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <main className="dash" aria-busy="true">
        <div className="dash-head">
          <div>
            <div className="dash-skel dash-skel--kick" />
            <div className="dash-skel dash-skel--title" />
          </div>
        </div>
        <div className="dash-skel dash-skel--row" />
        <div className="dash-skel dash-skel--row" />
        <div className="dash-skel dash-skel--small" />
        <div className="dash-skel dash-skel--small" />
      </main>
    );
  }

  if (error || !data) {
    return (
      <main className="dash">
        <div className="admin-notice admin-notice--err" role="alert">
          {error || "Painel indisponível."}{" "}
          <button type="button" onClick={() => void load()} className="underline font-bold">
            Tentar de novo
          </button>
        </div>
      </main>
    );
  }

  const { action, funnel, sales, stock } = data;
  const funnelTotal = funnel.reduce((acc, step) => acc + step.count, 0);
  const chartMax = Math.max(1, ...sales.series.map((d) => d.cents));
  const actionItems = [
    {
      key: "pendingPayment",
      label: "Aguardando pagamento",
      hint: "pedidos ainda não pagos",
      value: action.pendingPayment,
      href: "/orders?status=aguardando_pagamento",
      tone: action.pendingPayment > 0 ? "warn" : "idle",
    },
    {
      key: "awaitingSeparation",
      label: "Pagos, para separar",
      hint: "dinheiro entrou, produto parado",
      value: action.awaitingSeparation,
      href: "/orders?status=pagamento_aprovado",
      tone: action.awaitingSeparation > 0 ? "go" : "idle",
    },
    {
      key: "separating",
      label: "Em separação",
      hint: "operador já pegou o pedido",
      value: action.separating,
      href: "/orders?status=separacao",
      tone: "idle",
    },
    {
      key: "awaitingShipment",
      label: "Aguardando etiqueta ou postagem",
      hint: "embalado, falta despachar",
      value: action.awaitingShipment,
      href: "/orders?status=preparando_envio",
      tone: action.awaitingShipment > 0 ? "go" : "idle",
    },
    {
      key: "deliveryOverdue",
      label: "Entrega atrasada",
      hint: "passou do prazo estimado da etiqueta",
      value: action.deliveryOverdue,
      href: "/orders?delivery=overdue",
      tone: action.deliveryOverdue > 0 ? "bad" : "idle",
    },
    {
      key: "chargebacksDueSoon",
      label: "Chargebacks com prazo próximo",
      hint: "defesa vence em até 7 dias",
      value: action.chargebacksDueSoon,
      href: "/chargebacks?due=7d",
      tone: action.chargebacksDueSoon > 0 ? "bad" : "idle",
    },
  ];

  return (
    <main className="dash">
      <header className="dash-head">
        <div>
          <span className="admin-section-head__kicker">Início</span>
          <h1 className="admin-section-head__title">O que precisa de você agora</h1>
          <p className="dash-head__sub">
            Pedidos, vendas e estoque lidos do banco · atualizado às{" "}
            {new Date(data.generatedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
          </p>
        </div>
        <div className="dash-head__actions">
          {action.deliveryProblems > 0 ? (
            <Link href="/orders?delivery=problem" className="dash-pill dash-pill--bad">
              {action.deliveryProblems} problema(s) de entrega
            </Link>
          ) : null}
          <button type="button" className="dash-refresh" onClick={() => void load()}>
            Atualizar
          </button>
          <Link href="/products/new" className="btn-primary">
            Cadastrar produto
          </Link>
        </div>
      </header>

      <section className="dash-row dash-row--primary" aria-labelledby="dash-agir">
        <div className="dash-row__head">
          <h2 id="dash-agir">Preciso agir hoje</h2>
          <span className="dash-row__meta">clique para abrir a lista já filtrada</span>
        </div>
        <div className="dash-queue">
          {actionItems.map((item) => (
            <Link
              key={item.key}
              href={item.href}
              className={`dash-queue__item dash-queue__item--${item.tone}`}
            >
              <span className="dash-queue__count">{item.value}</span>
              <span className="dash-queue__text">
                <strong>{item.label}</strong>
                <small>{item.hint}</small>
              </span>
              <span className="dash-queue__go" aria-hidden="true">
                Abrir
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section className="dash-row dash-row--primary" aria-labelledby="dash-funil">
        <div className="dash-row__head">
          <h2 id="dash-funil">Andamento dos pedidos</h2>
          <span className="dash-row__meta">
            {funnelTotal} pedido(s) na operação agora
          </span>
        </div>
        {funnelTotal === 0 ? (
          <div className="dash-empty">
            <p>Nenhum pedido em andamento. Quando a primeira venda paga entrar, ela aparece aqui.</p>
            <Link href="/orders" className="dash-link">Ver todos os pedidos</Link>
          </div>
        ) : (
          <>
            <ol className="dash-funnel">
              {funnel.map((step, index) => {
                const width = Math.max(2, Math.round((step.count / funnelTotal) * 100));
                return (
                  <li key={step.key} className="dash-funnel__step">
                    <Link href={`/orders?status=${step.key}`} className="dash-funnel__link">
                      <span className="dash-funnel__count">{step.count}</span>
                      <span className="dash-funnel__label">{step.label}</span>
                      <span className="dash-funnel__track" aria-hidden="true">
                        <span
                          className={`dash-funnel__fill${index === funnel.length - 1 ? " dash-funnel__fill--done" : ""}`}
                          style={{ width: `${width}%` }}
                        />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ol>
            <p className="dash-note">
              A barra mostra a quantidade parada em cada etapa neste momento. Pedido entregue não conta como pendência.
            </p>
          </>
        )}
      </section>

      <section className="dash-row" aria-labelledby="dash-vendas">
        <div className="dash-row__head">
          <h2 id="dash-vendas">Vendas</h2>
          <span className="dash-row__meta">pedidos com pagamento confirmado</span>
        </div>

        <div className="dash-sales">
          <div className="dash-sales__numbers">
            <div>
              <span>Hoje</span>
              <strong>{brl(sales.todayCents)}</strong>
              <small>{sales.todayOrders} pedido(s)</small>
            </div>
            <div>
              <span>Últimos 7 dias</span>
              <strong>{brl(sales.weekCents)}</strong>
              <small>{sales.weekOrders} pedido(s)</small>
            </div>
            <div>
              <span>Este mês</span>
              <strong>{brl(sales.monthCents)}</strong>
              <small>{sales.monthOrders} pedido(s)</small>
            </div>
            <div>
              <span>Ticket médio do mês</span>
              <strong>{brl(sales.ticketCents)}</strong>
              <small>por pedido pago</small>
            </div>
          </div>

          <figure className="dash-chart">
            <figcaption>Últimos 30 dias</figcaption>
            <div
              className="dash-chart__bars"
              role="img"
              aria-label={`Vendas dos últimos 30 dias. Maior dia: ${brl(chartMax)}.`}
            >
              {sales.series.map((day) => (
                <span
                  key={day.date}
                  className="dash-chart__bar"
                  style={{ height: `${Math.max(2, Math.round((day.cents / chartMax) * 100))}%` }}
                  title={`${day.label}: ${brl(day.cents)} · ${day.orders} pedido(s)`}
                />
              ))}
            </div>
            <div className="dash-chart__axis" aria-hidden="true">
              <span>{sales.series[0]?.label ?? ""}</span>
              <span>{sales.series[Math.floor(sales.series.length / 2)]?.label ?? ""}</span>
              <span>{sales.series[sales.series.length - 1]?.label ?? ""}</span>
            </div>
          </figure>
        </div>

        <div className="dash-lists">
          <div className="dash-list">
            <h3>Mais vendidos em 30 dias</h3>
            {data.topProducts.length === 0 ? (
              <p className="dash-list__empty">Sem vendas pagas no período.</p>
            ) : (
              <ol>
                {data.topProducts.map((p, index) => (
                  <li key={`${p.sku}-${index}`}>
                    <span className="dash-list__rank">{index + 1}</span>
                    <span className="dash-list__name">
                      {p.name}
                      <small>{p.sku}</small>
                    </span>
                    <span className="dash-list__value">
                      {p.qty} un.
                      <small>{brl(p.revenueCents)}</small>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div className="dash-list">
            <h3>Últimos pedidos</h3>
            {data.latestOrders.length === 0 ? (
              <p className="dash-list__empty">Nenhum pedido recebido ainda.</p>
            ) : (
              <ol>
                {data.latestOrders.map((order) => (
                  <li key={order.id}>
                    <span className="dash-list__name">
                      <Link href={`/orders?status=${order.status}`} className="dash-link">
                        {order.number}
                      </Link>
                      <small>{order.customerName} · {when(order.createdAt)}</small>
                    </span>
                    <span className="dash-list__value">
                      {brl(order.totalCents)}
                      <small>{statusLabel(order.status)}</small>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      </section>

      <section className="dash-row dash-row--tight" aria-labelledby="dash-estoque">
        <div className="dash-row__head">
          <h2 id="dash-estoque">Estoque e cadastro</h2>
          <span className="dash-row__meta">o que trava a venda antes de acontecer</span>
        </div>

        <div className="dash-stock">
          <div className="dash-stock__counts">
            <Link href="/inventory?filter=low-stock">
              <strong>{stock.lowStockVariants}</strong>
              <span>SKU em estoque baixo</span>
            </Link>
            <Link href="/inventory?filter=out-of-stock">
              <strong>{stock.outOfStockVariants}</strong>
              <span>SKU esgotado</span>
            </Link>
            <Link href="/products?ready=noimage">
              <strong>{stock.noImage}</strong>
              <span>publicado(s) sem foto</span>
            </Link>
            <Link href="/products?ready=nodesc">
              <strong>{stock.noDescription}</strong>
              <span>publicado(s) sem descrição</span>
            </Link>
            <Link href="/products?ready=noweight">
              <strong>{stock.noWeight}</strong>
              <span>publicado(s) sem peso</span>
            </Link>
          </div>

          <div className="dash-stock__worst">
            <h3>Repor primeiro</h3>
            {stock.worst.length === 0 ? (
              <p className="dash-list__empty">Nenhum SKU com estoque positivo no limite mínimo.</p>
            ) : (
              <ol>
                {stock.worst.map((item) => (
                  <li key={item.variantId}>
                    <span className="dash-list__name">
                      {item.productName}
                      <small>{item.sku} · {item.variantName}</small>
                    </span>
                    <span className="dash-list__value">
                      {item.available} disp.
                      <small>mín. {item.minQuantity}</small>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
