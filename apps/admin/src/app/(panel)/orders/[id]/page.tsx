"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { adminJson, messageOf } from "../../../../lib/api";
import { useGateRedirect } from "../../../../lib/useGate";
import { Badge } from "../../../../components/ui/badge";
import { Button } from "../../../../components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "../../../../components/ui/card";
import {
  canBuyMeLabel,
  isMeShipment,
  quoteOptionDeadline,
  quoteOptionTitle,
  type MeQuoteOption,
  type MeQuoteResult,
} from "./melhor-envio";

type OrderItem = {
  id: string;
  sku: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  imageUrl: string | null;
};

type HistoryRow = {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  reason: string | null;
  actorType: string;
  createdAt: string;
};

type ShipmentEvent = {
  id: string;
  status: string;
  description: string | null;
  createdAt: string;
};

type Shipment = {
  id: string;
  carrier: string;
  trackingCode: string | null;
  estimatedDays: number | null;
  shippedAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  /** "melhor_envio" quando a etiqueta veio do provedor; "manual" no fluxo manual. */
  provider?: string | null;
  trackingUrl?: string | null;
  externalStatus?: string | null;
} | null;

type Payment = {
  id: string;
  provider: string;
  method: string;
  status: string;
  amountCents: number;
  capturedAt: string | null;
  createdAt: string;
} | null;

type Detail = {
  order: {
    id: string;
    number: string;
    status: string;
    subtotalCents: number;
    discountCents: number;
    shippingCents: number;
    totalCents: number;
    couponCode: string | null;
    paymentMethod: string | null;
    customerNotes: string | null;
    riskLevel: string | null;
    riskScore: number | null;
    createdAt: string;
    addressJson: Record<string, unknown>;
    customerName: string;
    customerEmail: string;
    invoiceKey?: string | null;
    invoiceUrl?: string | null;
  };
  customer: { id: string; name: string; email: string; cpf: string | null; phone: string | null } | null;
  items: OrderItem[];
  history: HistoryRow[];
  shipment: Shipment;
  shipmentEvents: ShipmentEvent[];
  payment: Payment;
  allowedTransitions: string[];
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

const TRANSITION_LABEL: Record<string, string> = {
  pagamento_aprovado: "Aprovar pagamento",
  separacao: "Iniciar separação",
  preparando_envio: "Finalizar separação",
  enviado: "Marcar como enviado",
  entregue: "Marcar entregue",
  cancelado: "Cancelar pedido",
  reembolsado: "Registrar reembolso",
  em_disputa: "Abrir disputa",
  chargeback_recebido: "Registrar chargeback",
  aguardando_revisao_manual: "Enviar para revisão",
  em_analise_antifraude: "Enviar para análise",
  pagamento_em_processamento: "Pagamento em processamento",
};

function statusLabel(status: string) {
  return STATUS_LABEL[status] ?? status.replace(/_/g, " ");
}

/** Espelho de SHIPMENT_EVENT_LABELS (@airsoft/shared) — o admin não depende do pacote. */
const SHIPMENT_EVENT_LABEL: Record<string, string> = {
  postado: "Objeto postado",
  em_transito: "Em trânsito",
  in_transit: "Em trânsito",
  saiu_para_entrega: "Saiu para entrega",
  out_for_delivery: "Saiu para entrega",
  aguardando_retirada: "Aguardando retirada na agência",
  exception: "Problema na entrega",
  delivery_exception: "Problema na entrega",
  problema: "Problema na entrega",
  failed: "Falha na entrega",
  devolvido: "Devolvido ao remetente",
  returned: "Devolvido ao remetente",
  cancelado: "Etiqueta cancelada",
  canceled: "Etiqueta cancelada",
  criada: "Etiqueta criada",
  pendente_pagamento: "Etiqueta devolvida ao carrinho",
  paga: "Etiqueta paga",
  gerada: "Etiqueta gerada",
  recebida_no_ponto: "Recebida no ponto de distribuição",
  postada: "Objeto postado",
  nao_entregue: "Não entregue",
  pausada: "Entrega interrompida — ação necessária",
  suspensa: "Encomenda suspensa",
};

function shipmentEventLabel(status: string) {
  return SHIPMENT_EVENT_LABEL[status] ?? statusLabel(status);
}

function brl(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function when(value: string | null | undefined) {
  if (!value) return "—";
  return new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function addressLines(address: Record<string, unknown>): string[] {
  const pick = (...keys: string[]): string => {
    for (const key of keys) {
      const value = address[key];
      if (typeof value === "string" && value.trim()) return value.trim();
      if (typeof value === "number") return String(value);
    }
    return "";
  };
  const street = pick("street", "logradouro", "address");
  const number = pick("number", "numero");
  const complement = pick("complement", "complemento");
  const neighborhood = pick("neighborhood", "bairro");
  const city = pick("city", "cidade");
  const state = pick("state", "uf", "estado");
  const zip = pick("zip", "cep", "postalCode");
  const recipient = pick("recipient", "destinatario", "name");
  return [
    recipient,
    [street, number].filter(Boolean).join(", ") + (complement ? ` — ${complement}` : ""),
    [neighborhood, city && state ? `${city}/${state}` : city].filter(Boolean).join(" · "),
    zip ? `CEP ${zip}` : "",
  ].filter(Boolean);
}

/** O que o operador deve fazer agora, em uma frase. */
function nextActionLabel(d: Detail): string {
  switch (d.order.status) {
    case "aguardando_pagamento":
      return d.payment?.status === "aprovado"
        ? "O pagamento foi aprovado pelo gateway: aprove o pedido para seguir."
        : "Aguardando a confirmação do pagamento pelo gateway. Nada a fazer por enquanto.";
    case "pagamento_em_processamento":
      return "O gateway ainda processa o pagamento. Se demorar, verifique em Pagamentos.";
    case "em_analise_antifraude":
      return "Análise de risco em andamento. Aprove ou cancele após a decisão.";
    case "aguardando_revisao_manual":
      return "Revisão manual pendente: confira o risco antes de aprovar ou cancelar.";
    case "pagamento_aprovado":
      return "Inicie a separação dos itens.";
    case "separacao":
      return "Confira cada item abaixo e finalize a separação.";
    case "preparando_envio":
      return "Embalado: registre a transportadora e o código de rastreio.";
    case "enviado":
      return "Acompanhe a entrega e marque quando o cliente receber.";
    case "entregue":
      return "Pedido entregue. Encerrado.";
    default:
      return "Pedido encerrado. Consulte o histórico abaixo.";
  }
}

export default function OrderDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const [data, setData] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [shipForm, setShipForm] = useState({ carrier: "", trackingCode: "", estimatedDays: "" });
  const [meBusy, setMeBusy] = useState<"quote" | "sync" | null>(null);
  const [meBuyingId, setMeBuyingId] = useState<number | null>(null);
  const [meQuote, setMeQuote] = useState<MeQuoteResult | null>(null);
  const [refundForm, setRefundForm] = useState({ amount: "", reason: "" });
  const [invoiceForm, setInvoiceForm] = useState({ key: "", url: "" });
  const [copied, setCopied] = useState(false);
  useGateRedirect(failure);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const json = await adminJson<Detail>(`/api/admin/orders/${encodeURIComponent(id)}`);
      setData(json);
      setFailure(null);
      setError("");
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao carregar o pedido."));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (data) {
      setInvoiceForm({ key: data.order.invoiceKey ?? "", url: data.order.invoiceUrl ?? "" });
    }
    // Só recarrega os campos quando troca de pedido.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.order.id]);

  const timeline = useMemo(() => {
    if (!data) return [];
    const entries = [
      ...data.history.map((h) => ({
        at: h.createdAt,
        title: h.fromStatus ? `${statusLabel(h.fromStatus)} → ${statusLabel(h.toStatus)}` : statusLabel(h.toStatus),
        detail: [h.reason, h.actorType !== "system" ? `por ${h.actorType}` : "automático"].filter(Boolean).join(" · "),
        source: "pedido" as const,
      })),
      ...data.shipmentEvents.map((e) => ({
        at: e.createdAt,
        title: `Expedição: ${shipmentEventLabel(e.status)}`,
        detail: e.description ?? "",
        source: "expedição" as const,
      })),
    ];
    return entries.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  }, [data]);

  async function transition(to: string, reason?: string) {
    if (!data || busy) return;
    if (to === "cancelado" && !window.confirm("Cancelar este pedido? O estoque reservado é liberado.")) return;
    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      await adminJson(`/api/admin/orders/${data.order.id}/transition`, {
        method: "POST",
        body: JSON.stringify({ status: to, ...(reason ? { reason } : {}) }),
      });
      setNotice(`Status alterado para ${statusLabel(to)}.`);
      setChecked(new Set());
      await load();
    } catch (e) {
      setFailure(e);
      setActionError(messageOf(e, "Falha ao alterar o status."));
    } finally {
      setBusy(false);
    }
  }

  async function copyTracking(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setActionError("Não foi possível copiar o código automaticamente. Selecione o texto e copie manualmente.");
    }
  }

  async function registerShipment(e: React.FormEvent) {    e.preventDefault();
    if (!data || busy) return;
    if (!shipForm.carrier.trim()) {
      setActionError("Informe a transportadora.");
      return;
    }
    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      await adminJson(`/api/admin/orders/${data.order.id}/shipment`, {
        method: "POST",
        body: JSON.stringify({
          carrier: shipForm.carrier.trim(),
          trackingCode: shipForm.trackingCode.trim() || undefined,
          estimatedDays: shipForm.estimatedDays ? Math.max(1, Math.round(Number(shipForm.estimatedDays))) : undefined,
        }),
      });
      setNotice("Expedição registrada e pedido marcado como enviado.");
      setShipForm({ carrier: "", trackingCode: "", estimatedDays: "" });
      await load();
    } catch (err) {
      setFailure(err);
      setActionError(messageOf(err, "Falha ao registrar a expedição."));
    } finally {
      setBusy(false);
    }
  }

  async function quoteMeLabel() {
    if (!data || meBusy || meBuyingId !== null) return;
    setMeBusy("quote");
    setMeQuote(null);
    setActionError("");
    setNotice("");
    try {
      const res = await adminJson<MeQuoteResult>(`/api/admin/orders/${data.order.id}/melhor-envio/quote`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setMeQuote(res);
      if (res.options.length === 0) {
        setActionError("Nenhum serviço retornou preço para este pedido. Confira o CEP de destino e tente de novo.");
      }
    } catch (e) {
      setFailure(e);
      setActionError(messageOf(e, "Falha ao cotar a etiqueta."));
    } finally {
      setMeBusy(null);
    }
  }

  async function buyMeLabel(option: MeQuoteOption) {
    if (!data || meBusy || meBuyingId !== null) return;
    if (
      !window.confirm(
        `Comprar a etiqueta ${quoteOptionTitle(option)} por ${brl(option.priceCents)} (prazo: ${quoteOptionDeadline(option)})? O valor é debitado da carteira Melhor Envio.`,
      )
    ) {
      return;
    }
    setMeBuyingId(option.id);
    setActionError("");
    setNotice("");
    try {
      await adminJson(`/api/admin/orders/${data.order.id}/melhor-envio/buy`, {
        method: "POST",
        body: JSON.stringify({ serviceId: option.id }),
      });
      setNotice(`Etiqueta gerada: ${quoteOptionTitle(option)} (${brl(option.priceCents)}).`);
      setMeQuote(null);
      await load();
    } catch (e) {
      setFailure(e);
      setActionError(messageOf(e, "Falha ao comprar a etiqueta."));
    } finally {
      setMeBuyingId(null);
    }
  }

  async function syncMeLabel() {
    if (!data || meBusy || meBuyingId !== null) return;
    setMeBusy("sync");
    setActionError("");
    setNotice("");
    try {
      const res = await adminJson<{ synced: boolean; changed: boolean }>(
        `/api/admin/orders/${data.order.id}/melhor-envio/sync`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setNotice(res.changed ? "Rastreio sincronizado: houve atualização." : "Rastreio sincronizado: sem mudança.");
      await load();
    } catch (e) {
      setFailure(e);
      setActionError(messageOf(e, "Falha ao sincronizar o rastreio."));
    } finally {
      setMeBusy(null);
    }
  }

  async function refundPaymentAction() {
    if (!data?.payment || busy) return;
    const reason = refundForm.reason.trim();
    if (reason.length < 3) {
      setActionError("Informe o motivo do estorno.");
      return;
    }
    const rawAmount = refundForm.amount.trim();
    const amountCents = rawAmount ? Math.round(Number(rawAmount.replace(",", ".")) * 100) : undefined;
    if (amountCents !== undefined && (!Number.isFinite(amountCents) || amountCents <= 0)) {
      setActionError("Valor de estorno inválido.");
      return;
    }
    if (
      !window.confirm(
        amountCents
          ? `Estornar ${brl(amountCents)} deste pagamento? Motivo: ${reason}`
          : `Estornar o pagamento inteiro (${brl(data.payment.amountCents)})? Motivo: ${reason}`,
      )
    ) {
      return;
    }
    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      await adminJson(`/api/admin/payments/${data.payment.id}/refund`, {
        method: "POST",
        body: JSON.stringify({ reason, ...(amountCents ? { amountCents } : {}) }),
      });
      setNotice("Estorno realizado.");
      setRefundForm({ amount: "", reason: "" });
      await load();
    } catch (e) {
      setFailure(e);
      setActionError(messageOf(e, "Falha ao estornar o pagamento."));
    } finally {
      setBusy(false);
    }
  }

  async function saveInvoice() {
    if (!data || busy) return;
    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      await adminJson(`/api/admin/orders/${data.order.id}/invoice`, {
        method: "PATCH",
        body: JSON.stringify({ invoiceKey: invoiceForm.key, invoiceUrl: invoiceForm.url }),
      });
      setNotice("Nota fiscal anexada ao pedido.");
      await load();
    } catch (e) {
      setFailure(e);
      setActionError(messageOf(e, "Falha ao salvar a nota fiscal."));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) {
    return (
      <main className="px-6 pb-24" aria-busy="true">
        <div className="grid grid-cols-1 gap-4">
          <div className="h-16 bg-[#0a0a0a] border border-[#111]" />
          <div className="h-40 bg-[#0a0a0a] border border-[#111]" />
          <div className="h-64 bg-[#0a0a0a] border border-[#111]" />
        </div>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="px-6 pb-24">
        <h1 className="sr-only">Pedido não encontrado</h1>
        <div className="admin-notice admin-notice--err" role="alert">
          {error || "Pedido não encontrado."}{" "}
          <Button type="button" variant="link" size="sm" className="h-auto min-h-0 px-0 font-bold underline" onClick={() => void load()}>
            Tentar de novo
          </Button>{" "}
          <Link href="/orders" className="underline font-bold">
            Voltar para pedidos
          </Link>
        </div>
      </main>
    );
  }

  const { order, customer, items, payment, shipment } = data;
  const checkedCount = items.filter((i) => checked.has(i.id)).length;
  const allChecked = items.length > 0 && checkedCount === items.length;
  const isCancellable = data.allowedTransitions.includes("cancelado");
  const otherTransitions = data.allowedTransitions.filter(
    (t) =>
      t !== "cancelado" &&
      t !== "enviado" &&
      t !== "pagamento_aprovado" &&
      !(order.status === "separacao" && t === "preparando_envio"),
  );
  const canApprove = order.status !== "pagamento_aprovado" && data.allowedTransitions.includes("pagamento_aprovado") && payment?.status === "aprovado";
  const awaitingPaymentConfirmation =
    data.allowedTransitions.includes("pagamento_aprovado") && payment?.status !== "aprovado" && order.status !== "pagamento_aprovado";

  return (
    <main className="px-6 pb-24">
      <div className="admin-section-head">
        <div>
          <span className="admin-section-head__kicker">
            <Link href="/orders" className="underline">
              Pedidos
            </Link>{" "}
            / #{order.number}
          </span>
          <h1 className="admin-section-head__title">Pedido #{order.number}</h1>
          <p className="admin-section-head__subtitle">
            {statusLabel(order.status)} · criado em {when(order.createdAt)} · {order.customerName}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" onClick={() => void load()} disabled={loading || busy}>
            Atualizar
          </Button>
        </div>
      </div>

      {actionError ? <p className="admin-notice admin-notice--err" role="alert">{actionError}</p> : null}
      {notice ? <p className="admin-notice admin-notice--ok" role="status">{notice}</p> : null}

      <Card className="mb-8" aria-labelledby="proxima-acao">
        <CardHeader>
          <CardTitle id="proxima-acao">Próxima ação</CardTitle>
          <CardDescription>{nextActionLabel(data)}</CardDescription>
          <CardAction>
            <Badge
              variant={
                order.status === "pagamento_aprovado"
                  ? "success"
                  : order.status === "cancelado" || order.status === "reembolsado"
                    ? "destructive"
                    : "warning"
              }
            >
              {statusLabel(order.status).toUpperCase()}
            </Badge>
          </CardAction>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            {canApprove ? (
              <Button type="button" variant="default" disabled={busy} onClick={() => void transition("pagamento_aprovado")}>
                Aprovar pagamento
              </Button>
            ) : null}
            {awaitingPaymentConfirmation ? (
              <span className="font-mono text-xs text-muted-foreground self-center">
                O botão de aprovar aparece quando o gateway confirmar o pagamento.
              </span>
            ) : null}
            {otherTransitions.map((to) => (
              <Button
                key={to}
                type="button"
                variant={to === "reembolsado" ? "destructive" : to === "pagamento_aprovado" ? "default" : "outline"}
                disabled={busy}
                onClick={() => void transition(to)}
              >
                {TRANSITION_LABEL[to] ?? statusLabel(to)}
              </Button>
            ))}
            {isCancellable ? (
              <Button type="button" variant="destructive" disabled={busy} onClick={() => void transition("cancelado")}>
                Cancelar pedido
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {order.status === "separacao" ? (
        <Card className="mb-12" aria-labelledby="checklist-separacao">
          <CardHeader>
            <CardTitle id="checklist-separacao">
              Checklist de separação · conferidos {checkedCount} de {items.length}
            </CardTitle>
          </CardHeader>
          <CardContent>
          <div className="admin-table-wrap">
            <table className="admin-table admin-table--cards">
              <thead>
                <tr>
                  <th>Conferido</th>
                  <th>Item</th>
                  <th>SKU</th>
                  <th>Qtd.</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td data-label="Conferido">
                      <label
                        className="grid min-h-11 min-w-11 place-items-center"
                        aria-label={`Marcar ${item.name} como separado`}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Marcar ${item.name} como separado`}
                          checked={checked.has(item.id)}
                          onChange={(e) => {
                            setChecked((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(item.id);
                              else next.delete(item.id);
                              return next;
                            });
                          }}
                        />
                        <span className="sr-only">Marcar {item.name} como separado</span>
                      </label>
                    </td>
                    <td data-label="Item" className="font-mono text-sm text-white">
                      <div className="flex items-center gap-3">
                        {item.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={item.imageUrl} alt="" width={40} height={40} className="object-contain border border-[#111]" />
                        ) : (
                          <span className="w-10 h-10 border border-[#111] flex items-center justify-center text-muted-foreground" aria-hidden="true">
                            ?
                          </span>
                        )}
                        {item.name}
                      </div>
                    </td>
                    <td data-label="SKU" className="font-mono text-xs text-muted-foreground">{item.sku}</td>
                    <td data-label="Qtd." className="font-mono text-sm text-white">{item.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="default"
              disabled={!allChecked || busy}
              onClick={() => void transition("preparando_envio", `Separação conferida: ${checkedCount}/${items.length} itens`)}
            >
              Finalizar separação
            </Button>
            <span className="font-mono text-xs text-muted-foreground">
              {allChecked ? "Todos os itens conferidos." : "Marque todos os itens para finalizar."}
            </span>
          </div>
          </CardContent>
        </Card>
      ) : null}

      {order.status === "preparando_envio" ? (
        <Card className="mb-12" aria-labelledby="expedicao">
          <CardHeader>
            <CardTitle id="expedicao">Expedição</CardTitle>
          </CardHeader>
          <CardContent>
          <form onSubmit={registerShipment} className="admin-form grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
            <div className="field">
              <label htmlFor="ship-carrier">Transportadora (obrigatória)</label>
              <input
                id="ship-carrier"
                className="input w-full"
                required
                value={shipForm.carrier}
                onChange={(e) => setShipForm({ ...shipForm, carrier: e.target.value })}
                placeholder="Ex.: Correios, Jadlog"
              />
            </div>
            <div className="field">
              <label htmlFor="ship-tracking">Código de rastreio</label>
              <input
                id="ship-tracking"
                className="input w-full"
                value={shipForm.trackingCode}
                onChange={(e) => setShipForm({ ...shipForm, trackingCode: e.target.value })}
                placeholder="Ex.: AA123456789BR"
              />
            </div>
            <div className="field">
              <label htmlFor="ship-days">Prazo estimado (dias)</label>
              <input
                id="ship-days"
                className="input w-full"
                type="number"
                min={1}
                value={shipForm.estimatedDays}
                onChange={(e) => setShipForm({ ...shipForm, estimatedDays: e.target.value })}
              />
            </div>
            <div className="field">
              <Button type="submit" variant="default" className="w-full" disabled={busy}>
                {busy ? "Registrando…" : "Marcar como enviado"}
              </Button>
            </div>
          </form>
          <p className="font-mono text-xs text-muted-foreground mt-3">
            Registrar a expedição muda o pedido para enviado e cria o evento de rastreio na mesma transação.
          </p>
          </CardContent>
        </Card>
      ) : null}

      {canBuyMeLabel(order.status, !!shipment) || isMeShipment(shipment?.provider) ? (
        <Card className="mb-12" aria-labelledby="etiqueta-me">
          <CardHeader>
            <CardTitle id="etiqueta-me">Etiqueta Melhor Envio</CardTitle>
            <CardDescription>
              A cotação usa o endereço do pedido e os dados da loja. A compra recota no servidor e debita a carteira
              Melhor Envio. Sem credencial configurada, a API responde erro explícito — nada é simulado.
            </CardDescription>
          </CardHeader>
          <CardContent>

            {isMeShipment(shipment?.provider) ? (
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  disabled={meBusy !== null || meBuyingId !== null}
                  onClick={() => void syncMeLabel()}
                >
                  {meBusy === "sync" ? "Sincronizando…" : "Sincronizar rastreio"}
                </Button>
                <span className="font-mono text-xs text-muted-foreground">
                  {shipment?.externalStatus
                    ? `Status no provedor: ${shipmentEventLabel(shipment.externalStatus)}`
                    : "Etiqueta já gerada para este pedido."}
                </span>
              </div>
            ) : (
              <div>
                <Button
                  type="button"
                  variant="default"
                  disabled={meBusy !== null || meBuyingId !== null}
                  onClick={() => void quoteMeLabel()}
                >
                  {meBusy === "quote" ? "Cotando…" : "Cotar etiqueta"}
                </Button>

                {meQuote ? (
                  <div className="mt-4">
                    {meQuote.options.length > 0 ? (
                      <div className="admin-table-wrap">
                        <table className="admin-table admin-table--cards">
                          <thead>
                            <tr>
                              <th>Serviço</th>
                              <th>Prazo</th>
                              <th>Preço</th>
                              <th>Ação</th>
                            </tr>
                          </thead>
                          <tbody>
                            {meQuote.options.map((option) => (
                              <tr key={option.id}>
                                <td data-label="Serviço" className="font-mono text-sm text-white">{quoteOptionTitle(option)}</td>
                                <td data-label="Prazo" className="font-mono text-sm text-muted-foreground">{quoteOptionDeadline(option)}</td>
                                <td data-label="Preço" className="font-mono text-sm text-white">{brl(option.priceCents)}</td>
                                <td data-label="Ação">
                                  <Button
                                    type="button"
                                    variant="default"
                                    disabled={meBusy !== null || meBuyingId !== null}
                                    onClick={() => void buyMeLabel(option)}
                                  >
                                    {meBuyingId === option.id ? "Comprando…" : "Comprar etiqueta"}
                                  </Button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                    {meQuote.rejected.length > 0 ? (
                      <p className="font-mono text-xs text-muted-foreground mt-3">
                        Indisponíveis: {meQuote.rejected.map((r) => `${r.name} (${r.error})`).join(" · ")}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2 flex flex-col gap-8">
          <Card aria-labelledby="itens">
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle id="itens">Itens do pedido</CardTitle>
              {items.length > 0 ? (
                <Button type="button" variant="outline" onClick={() => window.print()}>
                  Imprimir lista de separação
                </Button>
              ) : null}
            </CardHeader>
            <CardContent>
          <div className="admin-table-wrap">
            <table className="admin-table admin-table--cards">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>SKU</th>
                  <th>Qtd.</th>
                  <th>Unitário</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td data-label="Item" className="font-mono text-sm text-white">{item.name}</td>
                    <td data-label="SKU" className="font-mono text-xs text-muted-foreground">{item.sku}</td>
                    <td data-label="Qtd." className="font-mono text-sm text-white">{item.quantity}</td>
                    <td data-label="Unitário" className="font-mono text-sm text-muted-foreground">{brl(item.unitPriceCents)}</td>
                    <td data-label="Total" className="font-mono text-sm text-white">{brl(item.totalCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
            </CardContent>
          </Card>

          <Card aria-labelledby="linha-do-tempo">
            <CardHeader>
              <CardTitle id="linha-do-tempo">Linha do tempo</CardTitle>
            </CardHeader>
            <CardContent>
          {timeline.length === 0 ? (
            <div className="admin-empty">
              <p className="admin-empty__text">Nenhum evento registrado ainda.</p>
            </div>
          ) : (
            <ol className="list-none border-l border-[#111] pl-4">
              {timeline.map((entry, index) => (
                <li key={`${entry.at}-${index}`} className="mb-4 relative">
                  <span
                    className={`absolute -left-[1.35rem] top-1 w-2 h-2 ${entry.source === "expedição" ? "bg-[#fbbf24]" : "bg-[#8bcf16]"}`}
                    aria-hidden="true"
                  />
                  <div className="font-mono text-xs text-muted-foreground">{when(entry.at)} · {entry.source}</div>
                  <div className="font-mono text-sm text-white">{entry.title}</div>
                  {entry.detail ? <div className="font-mono text-xs text-muted-foreground">{entry.detail}</div> : null}
                </li>
              ))}
            </ol>
          )}
            </CardContent>
          </Card>
        </div>

        <aside className="lg:col-span-1 flex flex-col gap-6">
          <Card aria-labelledby="resumo">
            <CardHeader>
              <CardTitle id="resumo">Resumo</CardTitle>
              <CardDescription>Total do pedido</CardDescription>
            </CardHeader>
            <CardContent>
            <div className="text-xl font-bold text-foreground">{brl(order.totalCents)}</div>
            <dl className="font-mono text-xs text-muted-foreground mt-3 space-y-1">
              <div className="flex justify-between"><dt>Subtotal</dt><dd>{brl(order.subtotalCents)}</dd></div>
              <div className="flex justify-between"><dt>Desconto{order.couponCode ? ` (${order.couponCode})` : ""}</dt><dd>-{brl(order.discountCents)}</dd></div>
              <div className="flex justify-between"><dt>Frete</dt><dd>{brl(order.shippingCents)}</dd></div>
            </dl>
            </CardContent>
          </Card>

          <Card aria-labelledby="pagamento">
            <CardHeader>
              <CardTitle id="pagamento">Pagamento</CardTitle>
            </CardHeader>
            <CardContent>
            {payment ? (
              <>
                <div className="text-xl font-bold text-foreground">{brl(payment.amountCents)}</div>
                <p className="font-mono text-xs text-muted-foreground mt-2">
                  {payment.provider} · {payment.method} · {payment.status}
                  <br />
                  {payment.capturedAt ? `capturado em ${when(payment.capturedAt)}` : `criado em ${when(payment.createdAt)}`}
                </p>
                {payment.status === "aprovado" ? (
                  <form
                    className="mt-4 flex flex-col gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void refundPaymentAction();
                    }}
                  >
                    <label className="font-mono text-[0.7rem] uppercase tracking-widest text-muted-foreground" htmlFor="refund-amount">
                      Estornar (R$ — vazio = total)
                    </label>
                    <input
                      id="refund-amount"
                      className="input"
                      inputMode="decimal"
                      value={refundForm.amount}
                      onChange={(e) => setRefundForm({ ...refundForm, amount: e.target.value })}
                      placeholder="0,00"
                    />
                    <label className="font-mono text-[0.7rem] uppercase tracking-widest text-muted-foreground" htmlFor="refund-reason">
                      Motivo *
                    </label>
                    <input
                      id="refund-reason"
                      className="input"
                      required
                      value={refundForm.reason}
                      onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })}
                      placeholder="Ex.: cliente desistiu da compra"
                    />
                    <Button type="submit" variant="destructive" disabled={busy}>
                      Estornar pagamento
                    </Button>
                  </form>
                ) : null}
              </>
            ) : (
              <p className="font-mono text-xs text-muted-foreground">Nenhum pagamento registrado para este pedido.</p>
            )}
            </CardContent>
          </Card>

          <Card aria-labelledby="cliente">
            <CardHeader>
              <CardTitle id="cliente">Cliente</CardTitle>
            </CardHeader>
            <CardContent>
            <p className="font-mono text-sm text-white">{customer?.name ?? order.customerName}</p>
            <p className="font-mono text-xs text-muted-foreground">
              {customer?.email ?? order.customerEmail}
              <br />
              CPF: {customer?.cpf ?? "—"} · Tel.: {customer?.phone ?? "—"}
            </p>
            <div className="font-mono text-xs text-muted-foreground mt-3">
              {addressLines(order.addressJson).map((line) => (
                <div key={line}>{line}</div>
              ))}
            </div>
            </CardContent>
          </Card>

          <Card aria-labelledby="risco">
            <CardHeader>
              <CardTitle id="risco">Risco</CardTitle>
            </CardHeader>
            <CardContent>
            <div className="text-xl font-bold text-foreground">
              <Badge
                variant={order.riskLevel === "alto" ? "destructive" : order.riskLevel === "medio" ? "warning" : "success"}
              >
                {(order.riskLevel ?? "baixo").toUpperCase()} ({order.riskScore ?? 0})
              </Badge>
            </div>
            </CardContent>
          </Card>

          <Card aria-labelledby="expedicao-resumo">
            <CardHeader>
              <CardTitle id="expedicao-resumo">Expedição</CardTitle>
            </CardHeader>
            <CardContent>
            {shipment ? (
              <p className="font-mono text-xs text-muted-foreground">
                {shipment.carrier}
                <br />
                Rastreio: {shipment.trackingCode || "sem código"}
                <br />
                {shipment.estimatedDays ? `Prazo: ${shipment.estimatedDays} dia(s)` : "Prazo não informado"}
                <br />
                Postado em {when(shipment.shippedAt ?? shipment.createdAt)}
              </p>
            ) : (
              <p className="font-mono text-xs text-muted-foreground">Nenhuma etiqueta registrada.</p>
            )}
            {shipment?.trackingCode ? (
              <Button
                type="button"
                variant="outline"
                className="mt-3"
                onClick={() => void copyTracking(shipment.trackingCode as string)}
              >
                {copied ? "Copiado" : "Copiar código de rastreio"}
              </Button>
            ) : null}
            {shipment?.trackingUrl ? (
              <Button asChild variant="outline" className="mt-3">
                <a href={shipment.trackingUrl} target="_blank" rel="noreferrer">
                  Abrir rastreio no provedor
                </a>
              </Button>
            ) : null}
            <form
              className="mt-5 flex flex-col gap-2 border-t border-[#111] pt-4"
              onSubmit={(e) => {
                e.preventDefault();
                void saveInvoice();
              }}
            >
              <CardDescription>Nota fiscal (manual)</CardDescription>
              <input
                className="input"
                aria-label="Chave da NF-e (44 dígitos)"
                value={invoiceForm.key}
                onChange={(e) => setInvoiceForm({ ...invoiceForm, key: e.target.value })}
                placeholder="Chave de acesso (44 dígitos)"
                inputMode="numeric"
              />
              <input
                className="input"
                aria-label="URL da nota fiscal"
                value={invoiceForm.url}
                onChange={(e) => setInvoiceForm({ ...invoiceForm, url: e.target.value })}
                placeholder="URL pública da nota (https://…)"
              />
              <Button type="submit" variant="outline" disabled={busy}>
                Salvar nota fiscal
              </Button>
            </form>
            </CardContent>
          </Card>

          {order.customerNotes ? (
            <Card aria-labelledby="observacao-cliente">
              <CardHeader>
                <CardTitle id="observacao-cliente">Observação do cliente</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-mono text-xs text-muted-foreground">{order.customerNotes}</p>
              </CardContent>
            </Card>
          ) : null}
        </aside>
      </div>

      {/* Área exclusiva de impressão: no papel, todo o resto da tela fica oculto. */}
      <div id="picking-print" className="hidden print:block">
        <div style={{ fontFamily: "monospace", color: "#000" }}>
          <h1 style={{ fontSize: "18px", marginBottom: "4px" }}>LISTA DE SEPARAÇÃO — PEDIDO #{order.number}</h1>
          <p style={{ fontSize: "12px" }}>
            {when(order.createdAt)} · {order.customerName} · {customer?.email ?? order.customerEmail}
          </p>
          <p style={{ fontSize: "12px", marginBottom: "12px" }}>{addressLines(order.addressJson).join(" · ")}</p>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
            <thead>
              <tr>
                <th style={{ borderBottom: "1px solid #000", textAlign: "left", padding: "4px" }}>✓</th>
                <th style={{ borderBottom: "1px solid #000", textAlign: "left", padding: "4px" }}>SKU</th>
                <th style={{ borderBottom: "1px solid #000", textAlign: "left", padding: "4px" }}>Item</th>
                <th style={{ borderBottom: "1px solid #000", textAlign: "right", padding: "4px" }}>Qtd.</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td style={{ borderBottom: "1px solid #999", padding: "6px 4px" }}>☐</td>
                  <td style={{ borderBottom: "1px solid #999", padding: "6px 4px" }}>{item.sku}</td>
                  <td style={{ borderBottom: "1px solid #999", padding: "6px 4px" }}>{item.name}</td>
                  <td style={{ borderBottom: "1px solid #999", padding: "6px 4px", textAlign: "right" }}>{item.quantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p style={{ fontSize: "12px", marginTop: "12px" }}>Conferido por: ____________________ · Data: ____/____/______</p>
          <p style={{ fontSize: "12px" }}>Itens separados: ______ de {items.length} · Embalagem: ____________________</p>
        </div>
      </div>
      <style>{`@media print { body * { visibility: hidden; } #picking-print, #picking-print * { visibility: visible; } #picking-print { position: absolute; left: 0; top: 0; width: 100%; } }`}</style>
    </main>
  );
}
