"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { adminJson, messageOf } from "../../../lib/api";
import { useGateRedirect } from "../../../lib/useGate";
import {
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  Clock3,
  Package,
  PackageCheck,
  PackageOpen,
  Plus,
  Receipt,
  RefreshCw,
  TimerOff,
  TriangleAlert,
  Truck,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "../../../components/ui/card";
import { Progress } from "../../../components/ui/progress";
import { Separator } from "../../../components/ui/separator";
import { Skeleton } from "../../../components/ui/skeleton";

const ACTION_ICONS: Record<string, LucideIcon> = {
  pendingPayment: Clock3,
  awaitingSeparation: PackageCheck,
  separating: PackageOpen,
  awaitingShipment: Truck,
  deliveryOverdue: TimerOff,
  chargebacksDueSoon: TriangleAlert,
};

const FUNNEL_ICONS: Record<string, LucideIcon> = {
  pagamento_aprovado: Wallet,
  separacao: PackageOpen,
  preparando_envio: Package,
  enviado: Truck,
  entregue: CheckCircle2,
};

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

function statusVariant(status: string): "success" | "warning" | "destructive" | "secondary" {
  if (["pagamento_aprovado", "enviado", "entregue"].includes(status)) return "success";
  if (["cancelado", "reembolsado", "em_disputa", "chargeback_recebido"].includes(status)) return "destructive";
  if (["aguardando_pagamento", "pagamento_em_processamento", "em_analise_antifraude", "aguardando_revisao_manual"].includes(status)) return "warning";
  return "secondary";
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
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [status, setStatus] = useState("");
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  useGateRedirect(failure);

  const load = useCallback(async () => {
    // Um refresh NÃO apaga os dados já carregados: só a primeira abertura
    // mostra esqueletos. O operador continua vendo números enquanto atualiza.
    setRefreshing(true);
    try {
      const json = await adminJson<Dashboard>("/api/admin/dashboard");
      setData(json);
      setFailure(null);
      setError("");
      setStatus(`Atualizado às ${new Date(json.generatedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`);
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Não foi possível carregar o painel."));
      setStatus("Não foi possível atualizar. Exibindo os últimos dados carregados.");
    } finally {
      setInitialLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (initialLoading) {
    return (
      <main className="dash" aria-busy="true">
        <div className="dash-head">
          <div>
            <Skeleton className="mb-2.5 h-2.5 w-[90px]" />
            <Skeleton className="h-[30px] w-[min(420px,80vw)]" />
          </div>
        </div>
        <Skeleton className="h-[190px]" />
        <Skeleton className="h-[190px]" />
        <Skeleton className="h-[120px]" />
        <Skeleton className="h-[120px]" />
      </main>
    );
  }

  if (error || !data) {
    return (
      <main className="dash">
        <div className="admin-notice admin-notice--err" role="alert">
          {error || "Painel indisponível."}{" "}
          <Button type="button" variant="link" onClick={() => void load()} disabled={refreshing}>
            Tentar de novo
          </Button>
        </div>
      </main>
    );
  }

  const { action, funnel, sales, stock } = data;
  const funnelTotal = funnel.reduce((acc, step) => acc + step.count, 0);
  const chartMax = Math.max(1, ...sales.series.map((d) => d.cents));
  const chartMaxDay = sales.series.reduce<typeof sales.series[number] | undefined>(
    (best, day) => (!best || day.cents > best.cents ? day : best),
    undefined,
  );
  const chartMinPositiveDay = sales.series.reduce<typeof sales.series[number] | undefined>(
    (best, day) => (day.cents > 0 && (!best || day.cents < best.cents) ? day : best),
    undefined,
  );
  const topProductMaxRevenue = Math.max(1, ...data.topProducts.map((p) => p.revenueCents));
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
          <p className="dash-head__sub" aria-live="polite">
            {refreshing
              ? "Atualizando dados do banco…"
              : status || `Pedidos, vendas e estoque lidos do banco · atualizado às ${new Date(data.generatedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`}
          </p>
        </div>
        <div className="dash-head__actions">
          {action.deliveryProblems > 0 ? (
            <Link href="/orders?delivery=problem" className="dash-pill dash-pill--bad inline-flex min-h-[44px] items-center">
              <TriangleAlert size={14} aria-hidden="true" /> {action.deliveryProblems} problema(s) de entrega
            </Link>
          ) : null}
          <Button
            variant="outline"
            onClick={() => void load()}
            disabled={refreshing}
          >
            <RefreshCw size={15} aria-hidden="true" className={refreshing ? "animate-spin" : undefined} /> Atualizar
          </Button>
          <Button asChild>
            <Link href="/products/new">
              <Plus size={16} aria-hidden="true" /> Cadastrar produto
            </Link>
          </Button>
        </div>
      </header>

      <section aria-labelledby="dash-agir">
        <Card className="border-t-[3px] border-t-primary">
          <CardHeader className="gap-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
            <CardTitle id="dash-agir">Preciso agir hoje</CardTitle>
            <CardDescription>clique para abrir a lista já filtrada</CardDescription>
          </CardHeader>
          <CardContent>
        {actionItems.every((item) => item.value === 0) ? (
          <div className="dash-allclear" role="status">
            <CheckCircle2 size={18} aria-hidden="true" />
            <span><strong>Tudo em dia.</strong> Nenhum pedido ou contestação esperando você agora.</span>
          </div>
        ) : null}
        <div className="dash-queue">
          {actionItems.map((item) => {
            const QueueIcon = ACTION_ICONS[item.key];
            return (
            <Link
              key={item.key}
              href={item.href}
              className={`dash-queue__item dash-queue__item--${item.tone}`}
              aria-label={`${item.label}: ${item.value}. ${item.hint}. Abrir lista filtrada.`}
            >
              <span className="dash-queue__count" aria-hidden="true">{item.value}</span>
              {QueueIcon ? (
                <span className="dash-queue__icon" aria-hidden="true">
                  <QueueIcon size={20} strokeWidth={1.8} />
                </span>
              ) : null}
              <span className="dash-queue__text">
                <strong>{item.label}</strong>
                <small>{item.hint}</small>
              </span>
              <span className="dash-queue__go" aria-hidden="true">
                Abrir
              </span>
            </Link>
            );
          })}
        </div>
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="dash-funil">
        <Card className="border-t-[3px] border-t-primary">
          <CardHeader className="gap-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
            <CardTitle id="dash-funil">Andamento dos pedidos</CardTitle>
            <CardDescription>{funnelTotal} pedido(s) na operação agora</CardDescription>
          </CardHeader>
          <CardContent>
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
                const FunnelIcon = FUNNEL_ICONS[step.key];
              return (
                  <li key={step.key} className="dash-funnel__step">
                    <Link href={`/orders?status=${step.key}`} className="dash-funnel__link">
                      {FunnelIcon ? (
                        <span className="dash-funnel__icon" aria-hidden="true">
                          <FunnelIcon size={18} strokeWidth={1.8} />
                        </span>
                      ) : null}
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
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="dash-vendas" className="flex flex-col gap-6">
        <Card className="border-t-[3px] border-t-primary">
          <CardHeader>
            <CardTitle id="dash-vendas">Vendas do mês</CardTitle>
            <CardAction>
              <Badge variant="success">confirmado</Badge>
            </CardAction>
            <CardDescription>pedidos com pagamento confirmado neste mês</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid items-start gap-6 sm:grid-cols-2">
              <div>
                <p className="text-4xl font-semibold tracking-tight sm:text-5xl">{brl(sales.monthCents)}</p>
                <p className="mt-2 text-sm text-muted-foreground">{sales.monthOrders} pedido(s) neste mês</p>
              </div>
              <div>
                <div className="flex items-center justify-between gap-4 text-sm">
                  <span className="inline-flex items-center gap-2 text-muted-foreground">
                    <CalendarDays size={13} aria-hidden="true" /> Hoje
                  </span>
                  <span className="text-right">
                    <span className="font-medium">{brl(sales.todayCents)}</span>
                    <span className="block text-xs text-muted-foreground">{sales.todayOrders} pedido(s)</span>
                  </span>
                </div>
                <Separator className="my-3" />
                <div className="flex items-center justify-between gap-4 text-sm">
                  <span className="inline-flex items-center gap-2 text-muted-foreground">
                    <CalendarRange size={13} aria-hidden="true" /> Últimos 7 dias
                  </span>
                  <span className="text-right">
                    <span className="font-medium">{brl(sales.weekCents)}</span>
                    <span className="block text-xs text-muted-foreground">{sales.weekOrders} pedido(s)</span>
                  </span>
                </div>
                <Separator className="my-3" />
                <div className="flex items-center justify-between gap-4 text-sm">
                  <span className="inline-flex items-center gap-2 text-muted-foreground">
                    <Receipt size={13} aria-hidden="true" /> Ticket médio do mês
                  </span>
                  <span className="text-right">
                    <span className="font-medium">{brl(sales.ticketCents)}</span>
                    <span className="block text-xs text-muted-foreground">por pedido pago</span>
                  </span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Vendas</CardTitle>
            <CardDescription>por dia, nos últimos 30 dias</CardDescription>
          </CardHeader>
          <CardContent>

          <figure className="dash-chart">
            <figcaption>Últimos 30 dias</figcaption>
            <div className="dash-chart__bars" aria-hidden="true">
              {sales.series.map((day) => (
                <span
                  key={day.date}
                  className="dash-chart__bar"
                  style={{
                    height: `${Math.max(2, Math.round((day.cents / chartMax) * 100))}%`,
                    ...(day.cents === chartMax ? { background: "var(--primary)" } : {}),
                  }}
                  title={`${day.label}: ${brl(day.cents)} · ${day.orders} pedido(s)`}
                />
              ))}
            </div>
            <div className="dash-chart__axis" aria-hidden="true">
              <span>{sales.series[0]?.label ?? ""}</span>
              <span>{sales.series[Math.floor(sales.series.length / 2)]?.label ?? ""}</span>
              <span>{sales.series[sales.series.length - 1]?.label ?? ""}</span>
            </div>
            {chartMaxDay ? (
              <p className="mt-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                Maior dia: {chartMaxDay.label} · {brl(chartMaxDay.cents)}
                {chartMinPositiveDay && chartMinPositiveDay.cents > 0 && chartMinPositiveDay.date !== chartMaxDay.date
                  ? ` · Menor dia: ${chartMinPositiveDay.label} · ${brl(chartMinPositiveDay.cents)}`
                  : null}
              </p>
            ) : null}
            {/* Equivalente textual do gráfico: leitor de tela e teclado têm
                acesso aos mesmos valores, sem depender de cor ou altura.
                O wrapper esconde a tabela sem que ela estoure a página: o
                utilitário sr-only usa position:absolute e, sozinha, a
                tabela de 30 linhas empurrava a rolagem vertical do painel
                (a página "descia" quase mil pixels além do conteúdo). */}
            <div className="dash-sr-table">
              <table className="sr-only">
                <caption>Vendas por dia nos últimos 30 dias</caption>
                <thead><tr><th scope="col">Data</th><th scope="col">Vendas</th><th scope="col">Pedidos pagos</th></tr></thead>
                <tbody>
                  {sales.series.map((day) => (
                    <tr key={day.date}>
                      <th scope="row">{day.label}</th>
                      <td>{brl(day.cents)}</td>
                    <td>{day.orders}</td>
                  </tr>
                ))}
                </tbody>
              </table>
            </div>
          </figure>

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
                    <span className="dash-list__name min-w-0 [overflow-wrap:anywhere]">
                      {p.name}
                      <small>{p.sku}</small>
                    </span>
                    <span aria-hidden="true" className="w-10 shrink-0 sm:w-16">
                      <Progress value={Math.round((p.revenueCents / topProductMaxRevenue) * 100)} className="h-1.5 w-10 sm:w-16" />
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
                    <span className="dash-list__name min-w-0 [overflow-wrap:anywhere]">
                      <Link href={`/orders/${order.id}`} className="dash-link">
                        {order.number}
                      </Link>
                      <small>{order.customerName} · {when(order.createdAt)}</small>
                    </span>
                    <span className="dash-list__value">
                      {brl(order.totalCents)}
                      <small><Badge variant={statusVariant(order.status)} size="sm">{statusLabel(order.status)}</Badge></small>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
          </CardContent>
          <CardFooter className="border-t">
            <Button variant="outline" className="w-full" asChild>
              <Link href="/orders">Ver todos os pedidos</Link>
            </Button>
          </CardFooter>
        </Card>
      </section>

      <section aria-labelledby="dash-estoque">
        <Card>
          <CardHeader className="gap-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
            <CardTitle id="dash-estoque">Estoque e cadastro</CardTitle>
            <CardDescription>o que trava a venda antes de acontecer</CardDescription>
          </CardHeader>
          <CardContent className="pb-4">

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
                    <span className="dash-list__name min-w-0 [overflow-wrap:anywhere]">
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
          </CardContent>
        </Card>
      </section>
    </main>
  );
}
