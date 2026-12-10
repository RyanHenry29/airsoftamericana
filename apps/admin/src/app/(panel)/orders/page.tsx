"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { adminJson, messageOf } from "../../../lib/api";
import { useGateRedirect } from "../../../lib/useGate";

type Order = {
  id: string;
  number: string;
  customerName: string;
  customerEmail: string;
  status: string;
  totalCents: number;
  // Pedido criado fora do checkout (importação, teste, correção manual) pode
  // não ter passado pelo antifraude: risk_level é NULL no banco.
  riskLevel: string | null;
  riskScore: number | null;
  createdAt: string;
};

function brl(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** Passo a passo visível do pedido: Pago → Separando → Enviado → Entregue. */
const ORDER_FLOW = ["Pago", "Separando", "Enviado", "Entregue"] as const;
function flowStep(status: string): number {
  switch (status) {
    case "pagamento_aprovado":
      return 1;
    case "separacao":
    case "preparando_envio":
      return 2;
    case "enviado":
      return 3;
    case "entregue":
      return 4;
    default:
      return 0;
  }
}

function OrderStepper({ status }: { status: string }) {
  const step = flowStep(status);
  if (step === 0) return null;
  return (
    <ol className="flex flex-wrap gap-1 mt-2 list-none" aria-label={`Pedido: etapa ${step} de 4`}>
      {ORDER_FLOW.map((label, i) => (
        <li
          key={label}
          className={`font-mono text-[0.65rem] uppercase tracking-wide px-2 py-0.5 border ${
            i < step ? "border-[#8bcf16] text-[#8bcf16]" : "border-[#333] text-[#666]"
          }`}
        >
          {label}
        </li>
      ))}
    </ol>
  );
}

/**
 * Espelho enxuto de ORDER_TRANSITIONS (@airsoft/shared) para decidir quais
 * botões mostrar. A autoridade é a API: transição inválida volta 409 e o
 * erro aparece aqui sem derrubar a lista.
 */
const APPROVABLE = new Set(["aguardando_pagamento", "pagamento_em_processamento", "em_analise_antifraude", "aguardando_revisao_manual"]);
const CANCELLABLE = new Set(["aguardando_pagamento", "pagamento_em_processamento", "em_analise_antifraude", "aguardando_revisao_manual", "pagamento_aprovado", "separacao", "preparando_envio"]);

const DELIVERY_LABEL: Record<string, string> = {
  overdue: "entrega atrasada",
  problem: "problema na entrega",
};

const actionBtn =
  "font-mono text-[0.75rem] uppercase font-bold py-1 px-3 border border-[#111] text-[#666] hover:border-[#8bcf16] hover:text-[#8bcf16] transition-colors";
const dangerBtn =
  "font-mono text-[0.75rem] uppercase font-bold py-1 px-3 border border-[#111] text-[#dc2626] hover:bg-[#dc2626] hover:text-[#fff] transition-colors";

function OrdersInner() {
  const searchParams = useSearchParams();
  const statusFilter = searchParams.get("status") ?? "";
  const deliveryFilter = searchParams.get("delivery") ?? "";
  const [items, setItems] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState("");
  useGateRedirect(failure);

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        // Entrega atrasada/problema é filtro de servidor: a lista precisa ter
        // exatamente as mesmas linhas que o cartão do painel contou.
        const url = deliveryFilter
          ? `/api/admin/orders?delivery=${encodeURIComponent(deliveryFilter)}`
          : "/api/admin/orders";
        const json = await adminJson<{ items?: Order[] }>(url);
        setItems(json.items ?? []);
        setFailure(null);
        setError("");
      } catch (e) {
        setFailure(e);
        setError(messageOf(e, "Falha ao carregar pedidos."));
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [deliveryFilter]);

  // O filtro de entrega já veio do servidor; o status continua refinando a
  // lista na tela (os dois combinam, como o operador espera).
  const visible = statusFilter ? items.filter((o) => o.status === statusFilter) : items;

  async function transition(id: string, to: string) {
    if (busyId) return;
    setBusyId(id);
    setActionError("");
    try {
      await adminJson(`/api/admin/orders/${id}/transition`, {
        method: "POST",
        body: JSON.stringify({ status: to }),
      });
      setItems((prev) => prev.map((o) => (o.id === id ? { ...o, status: to } : o)));
    } catch (e) {
      setFailure(e);
      setActionError(messageOf(e, "Falha ao alterar status do pedido."));
    } finally {
      setBusyId(null);
    }
  }

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectVisible() {
    setSelected((prev) => {
      const allVisible = visible.length > 0 && visible.every((o) => prev.has(o.id));
      const next = new Set(prev);
      if (allVisible) {
        for (const o of visible) next.delete(o.id);
      } else {
        for (const o of visible) next.add(o.id);
      }
      return next;
    });
  }

  // Ação em lote: aplica a MESMA transição individual (mesmo endpoint, mesma
  // validação no servidor) em sequência, só nos pedidos elegíveis da seleção.
  // Falha de um item não interrompe os demais — o resumo fica visível.
  async function bulkTransition(to: string, eligibility: (status: string) => boolean, label: string) {
    if (bulkBusy) return;
    const targets = items.filter((o) => selected.has(o.id) && eligibility(o.status));
    if (targets.length === 0) {
      setBulkResult(`Nenhum pedido selecionado está apto para "${label}".`);
      return;
    }
    if (to === "cancelado" && !window.confirm(`Cancelar ${targets.length} pedido(s)? O estoque reservado é liberado.`)) return;
    setBulkBusy(true);
    setActionError("");
    let ok = 0;
    const failures: string[] = [];
    for (const order of targets) {
      setBusyId(order.id);
      try {
        await adminJson(`/api/admin/orders/${order.id}/transition`, {
          method: "POST",
          body: JSON.stringify({ status: to }),
        });
        ok += 1;
        setItems((prev) => prev.map((o) => (o.id === order.id ? { ...o, status: to } : o)));
        setSelected((prev) => {
          const next = new Set(prev);
          next.delete(order.id);
          return next;
        });
      } catch (e) {
        setFailure(e);
        failures.push(`#${order.number}: ${messageOf(e, "falha")}`);
      }
    }
    setBusyId(null);
    setBulkBusy(false);
    setBulkResult(
      failures.length === 0
        ? `${label}: ${ok} pedido(s) atualizado(s).`
        : `${label}: ${ok} ok, ${failures.length} falharam — ${failures.join(" · ")}`,
    );
  }

  async function ship(order: Order) {
    if (busyId) return;
    const carrier = window.prompt("Transportadora (ex.: Correios, Jadlog):");
    if (!carrier?.trim()) return;
    const trackingCode = window.prompt("Código de rastreio (opcional):") ?? "";
    setBusyId(order.id);
    setActionError("");
    try {
      await adminJson(`/api/admin/orders/${order.id}/shipment`, {
        method: "POST",
        body: JSON.stringify({ carrier: carrier.trim(), trackingCode: trackingCode.trim() || undefined }),
      });
      setItems((prev) => prev.map((o) => (o.id === order.id ? { ...o, status: "enviado" } : o)));
    } catch (e) {
      setFailure(e);
      setActionError(messageOf(e, "Falha ao registrar a expedição."));
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <main className="px-6 pb-24">
        <div className="grid grid-cols-1 gap-4">
          <div className="h-20 bg-[#0a0a0a] border border-[#111]" />
          <div className="h-20 bg-[#0a0a0a] border border-[#111]" />
        </div>
      </main>
    );
  }

  if (error) {
    return (
      <main className="px-6 py-24 text-center">
        <div className="font-mono font-black text-6xl uppercase tracking-tighter text-[#dc2626] mb-6">
          ERR
        </div>
        <h1 className="font-display font-black text-4xl md:text-5xl uppercase leading-none tracking-tighter text-white mb-6">
          Erro ao carregar
        </h1>
        <p className="text-[#666] font-mono text-xs mb-10 max-w-md mx-auto">{error}</p>
      </main>
    );
  }

  return (
    <main className="px-6 pb-24">
      <div className="admin-section-head">
        <div>
          <span className="admin-section-head__kicker">Operação</span>
          <h1 className="admin-section-head__title">Pedidos</h1>
          <p className="admin-section-head__subtitle">Visualizar, alterar status, expedição e rastreio</p>
        </div>
      </div>

      {deliveryFilter ? (
        <p className="admin-notice" role="status">
          Filtrando por <strong>{DELIVERY_LABEL[deliveryFilter] ?? deliveryFilter}</strong> ({visible.length} pedido(s) na lista).{" "}
          <Link href="/orders" className="underline font-bold">Limpar filtro</Link>
        </p>
      ) : statusFilter ? (
        <p className="admin-notice" role="status">
          Filtrando por status <strong>{statusFilter.replace(/_/g, " ").toUpperCase()}</strong> ({visible.length} de {items.length}).{" "}
          <Link href="/orders" className="underline font-bold">Limpar filtro</Link>
        </p>
      ) : null}
      {actionError ? (
        <p className="admin-notice admin-notice--err" role="alert">{actionError}</p>
      ) : null}
      {selected.size > 0 ? (
        <p className="admin-notice" role="status">
          <strong>{selected.size} selecionado(s)</strong>{" "}
          <button type="button" disabled={bulkBusy} onClick={() => void bulkTransition("pagamento_aprovado", (s) => APPROVABLE.has(s), "Aprovar pagamento")} className={actionBtn}>
            Aprovar pagamento
          </button>{" "}
          <button type="button" disabled={bulkBusy} onClick={() => void bulkTransition("separacao", (s) => s === "pagamento_aprovado", "Iniciar separação")} className={actionBtn}>
            Iniciar separação
          </button>{" "}
          <button type="button" disabled={bulkBusy} onClick={() => void bulkTransition("cancelado", (s) => CANCELLABLE.has(s), "Cancelar")} className={dangerBtn}>
            Cancelar selecionados
          </button>{" "}
          <button type="button" disabled={bulkBusy} onClick={() => { setSelected(new Set()); setBulkResult(""); }} className={actionBtn}>
            Limpar seleção
          </button>
          {bulkBusy ? <span> Aplicando…</span> : null}
        </p>
      ) : null}
      {bulkResult ? (
        <p className="admin-notice" role="status">{bulkResult}</p>
      ) : null}

      {visible.length === 0 ? (
        <div className="admin-empty">
          <div className="admin-empty__num">0</div>
          <h2 className="admin-empty__title">{items.length === 0 ? "Nenhum pedido ainda" : "Nenhum pedido neste filtro"}</h2>
          <p className="admin-empty__text">
            {items.length === 0
              ? "Os pedidos aparecem aqui à medida que os clientes finalizam a compra."
              : deliveryFilter
                ? "Nenhum pedido enviado está nessa condição de entrega agora."
                : "Nenhum pedido está neste status no momento."}
          </p>
          {statusFilter || deliveryFilter ? (
            <Link href="/orders" className="btn-primary px-8 py-3">VER TODOS</Link>
          ) : null}
        </div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label="Selecionar pedidos visíveis"
                    checked={visible.length > 0 && visible.every((o) => selected.has(o.id))}
                    onChange={toggleSelectVisible}
                  />
                </th>
                <th>Pedido</th>
                <th>Cliente</th>
                <th>Valor</th>
                <th>Status</th>
                <th>Risco</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((o) => (
                <tr key={o.id} className="group">
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Selecionar pedido ${o.number}`}
                      checked={selected.has(o.id)}
                      disabled={bulkBusy}
                      onChange={() => toggleSelected(o.id)}
                    />
                  </td>
                  <td>
                    <Link href={`/orders/${o.id}`} className="font-mono text-sm font-bold text-white underline-offset-4 hover:underline">
                      #{o.number}
                    </Link>
                    <span className="font-mono text-[0.75rem] uppercase tracking-widest text-[#666] block mt-1">
                      {new Date(o.createdAt).toLocaleString("pt-BR")}
                    </span>
                  </td>
                  <td>
                    <div className="font-mono text-sm text-white">{o.customerName}</div>
                    <span className="font-mono text-[0.75rem] uppercase tracking-widest text-[#666] block mt-1">
                      {o.customerEmail}
                    </span>
                  </td>
                  <td className="font-mono text-sm font-bold text-[#8bcf16]">{brl(o.totalCents)}</td>
                  <td>
                    <span className={`admin-badge ${o.status === "pagamento_aprovado" ? "admin-badge--ok" : o.status.includes("cancel") || o.status.includes("reembols") ? "admin-badge--err" : "admin-badge--warn"}`}>
                      {o.status.replace(/_/g, " ").toUpperCase()}
                    </span>
                    <OrderStepper status={o.status} />
                  </td>
                  <td>
                    <span className={`admin-badge ${o.riskLevel === "alto" ? "admin-badge--err" : o.riskLevel === "medio" ? "admin-badge--warn" : o.riskLevel === "baixo" ? "admin-badge--ok" : ""}`}>
                      {o.riskLevel ? `${o.riskLevel.toUpperCase()} (${o.riskScore ?? 0})` : "Não avaliado"}
                    </span>
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-2">
                      {APPROVABLE.has(o.status) && (
                        <button type="button" disabled={busyId === o.id} onClick={() => transition(o.id, "pagamento_aprovado")} className={actionBtn}>
                          Aprovar pagamento
                        </button>
                      )}
                      {o.status === "pagamento_aprovado" && (
                        <button type="button" disabled={busyId === o.id} onClick={() => transition(o.id, "separacao")} className={actionBtn}>
                          Iniciar separação
                        </button>
                      )}
                      {o.status === "separacao" && (
                        <button type="button" disabled={busyId === o.id} onClick={() => transition(o.id, "preparando_envio")} className={actionBtn}>
                          Preparar envio
                        </button>
                      )}
                      {o.status === "preparando_envio" && (
                        <button type="button" disabled={busyId === o.id} onClick={() => ship(o)} className={actionBtn}>
                          Marcar como enviado
                        </button>
                      )}
                      {o.status === "enviado" && (
                        <button type="button" disabled={busyId === o.id} onClick={() => transition(o.id, "entregue")} className={actionBtn}>
                          Marcar entregue
                        </button>
                      )}
                      {CANCELLABLE.has(o.status) && (
                        <button
                          type="button"
                          disabled={busyId === o.id}
                          onClick={() => { if (window.confirm("Cancelar este pedido? O estoque reservado é liberado.")) transition(o.id, "cancelado"); }}
                          className={dangerBtn}
                        >
                          Cancelar
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}

export default function OrdersPage() {
  return (
    <Suspense
      fallback={
        <main className="px-6 pb-24">
          <div className="grid grid-cols-1 gap-4">
            <div className="h-20 bg-[#0a0a0a] border border-[#111]" />
          </div>
        </main>
      }
    >
      <OrdersInner />
    </Suspense>
  );
}
