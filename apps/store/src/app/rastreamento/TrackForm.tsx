// language: TSX, file: apps/store/src/app/rastreamento/TrackForm.tsx, target: Next.js App Router
// Consulta de rastreamento: número do pedido + e-mail.
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, PackageSearch, Copy, Check } from "lucide-react";
import { OrderProgress } from "../conta/OrderProgress";

const API_URL = "";

// Mesmo formato de nextOrderNumber em apps/api/src/services/orders.ts: AA-<6 dígitos>-<6 dígitos>.
const ORDER_NUMBER_PATTERN = /^AA-\d{6}-\d{6}$/;

type TrackEvent = {
  status: string;
  label: string;
  at: string;
  kind: "order" | "shipment";
  description?: string | null;
};

type TrackResult = {
  order: {
    number: string;
    status: string;
    statusLabel: string;
    subtotalCents: number;
    discountCents: number;
    shippingCents: number;
    totalCents: number;
    paymentMethod: string | null;
    createdAt: string;
  };
  items: { name: string; quantity: number; unitPriceCents: number; totalCents: number }[];
  shipment: {
    carrier: string;
    trackingCode: string | null;
    trackingUrl: string | null;
    estimatedDays: number | null;
    shippedAt: string | null;
    deliveredAt: string | null;
    estimatedDelivery: string | null;
  } | null;
  events: { status: string; description: string | null; createdAt: string }[];
  history: { toStatus: string; reason: string | null; createdAt: string }[];
  timeline: TrackEvent[];
};

/** A linha do tempo vem de OrderProgress (conta/OrderProgress.tsx) — mesma régua de Meus pedidos e do modal. */

function brl(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function dateBr(iso: string) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export function TrackForm() {
  const [number, setNumber] = useState("");
  const [email, setEmail] = useState("");
  const [result, setResult] = useState<TrackResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [loggedEmail, setLoggedEmail] = useState<string | null>(null);

  // Logado, o cliente acompanha em Meus pedidos sem código+e-mail — o
  // formulário abaixo continua para quem comprou como visitante.
  useEffect(() => {
    let alive = true;
    fetch(`${API_URL}/api/auth/me`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (alive && j?.customer?.email) setLoggedEmail(j.customer.email);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  async function track(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setResult(null);
    setCopied(false);
    const normalizedNumber = number.trim().toUpperCase();
    if (!ORDER_NUMBER_PATTERN.test(normalizedNumber)) {
      setError("Número do pedido inválido. Use o formato AA-000000-000000 (ex.: AA-261212-000001).");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(
        `${API_URL}/api/store/orders/track?number=${encodeURIComponent(normalizedNumber)}&email=${encodeURIComponent(email)}`,
        { credentials: "include" },
      );
      const json = (await res.json()) as TrackResult & { error?: { message?: string } };
      if (!res.ok) {
        setError(json.error?.message ?? "Não foi possível localizar o pedido.");
        return;
      }
      setResult(json);
    } catch {
      setError("Erro de conexão com a API.");
    } finally {
      setBusy(false);
    }
  }

  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Não foi possível copiar o código de rastreio.");
    }
  }

  // Mensagem clara para os três estados que o cliente não sabe decifrar sozinho
  // (aceite do backlog): problema na entrega, prazo estourado sem entrega e
  // código de rastreio ainda não gerado. Deriva só do que a API já devolveu —
  // problema já resolvido (entregue depois do evento) não gera aviso.
  const shipmentInfo = result?.shipment ?? null;
  const isDelivered = Boolean(shipmentInfo?.deliveredAt) || result?.order.status === "entregue";
  const hasDeliveryProblem =
    !isDelivered &&
    (result?.timeline.some((ev) => ["exception", "delivery_exception", "problema", "failed"].includes(ev.status)) ?? false);
  const estimatedAt = shipmentInfo?.estimatedDelivery ? new Date(shipmentInfo.estimatedDelivery) : null;
  const isOverdue = !isDelivered && estimatedAt != null && estimatedAt.getTime() < Date.now();
  const awaitingTrackingCode = Boolean(shipmentInfo) && !shipmentInfo!.trackingCode && !isDelivered;

  return (
    <>
      {loggedEmail && (
        <div className="track__logged" role="status">
          <p>
            Você está logado como <strong>{loggedEmail}</strong> — seus pedidos ficam em Meus pedidos, sem precisar digitar código e e-mail aqui.
          </p>
          <Link href="/conta/pedidos" className="btn-primary">
            Ver meus pedidos
          </Link>
        </div>
      )}
      <form onSubmit={track} className="track__form" aria-label="Consultar pedido" aria-busy={busy}>
        <p className="track__form-hint" id="track-form-hint">
          Use o número do pedido e o e-mail informado na compra para ver o status.
        </p>
        <div>
          <label htmlFor="track-number">Número do pedido</label>
          <input
            id="track-number"
            name="orderNumber"
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            placeholder="AA-261212-000001"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            inputMode="text"
            required
            aria-describedby="track-form-hint"
          />
        </div>
        <div>
          <label htmlFor="track-email">E-mail da compra</label>
          <input
            id="track-email"
            name="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="seu@email.com"
            autoComplete="email"
            inputMode="email"
            spellCheck={false}
            required
            aria-describedby="track-form-hint"
          />
        </div>
        <button type="submit" className="btn-primary" disabled={busy} aria-label={busy ? "Consultando pedido" : undefined}>
          {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <PackageSearch size={16} aria-hidden="true" />}
          {busy ? "Consultando…" : "Consultar"}
        </button>
      </form>

      <div aria-live="polite" aria-atomic="true">
        {error && <p className="track__error" role="alert">{error}</p>}
      </div>

      {result && (
        <div className="track__result" aria-live="polite" aria-label={`Resultado do pedido ${result.order.number}`}>
          <div className="track__head">
            <div>
              <span className="sec-kicker">Pedido {result.order.number}</span>
              <p className="track__status" role="status">{result.order.statusLabel}</p>
            </div>
            <span className="track__total" aria-label={`Total ${brl(result.order.totalCents)}`}>{brl(result.order.totalCents)}</span>
          </div>

          <OrderProgress status={result.order.status} />

          {hasDeliveryProblem ? (
            <p className="track__notice track__notice--problem" role="status">
              Houve um problema na entrega. Acompanhe pelo link da transportadora acima ou fale com o atendimento — a gente resolve com você.
            </p>
          ) : isOverdue && shipmentInfo?.estimatedDelivery ? (
            <p className="track__notice" role="status">
              O prazo estimado era {dateBr(shipmentInfo.estimatedDelivery)} e ainda não consta como entregue. Se não chegar em até 1 dia útil, fale com o atendimento.
            </p>
          ) : null}
          {awaitingTrackingCode ? (
            <p className="track__notice" role="status">
              O código de rastreio ainda não foi gerado. Assim que a transportadora receber o pacote, ele aparece aqui.
            </p>
          ) : null}

          {result.shipment && (
            <div className="track__shipment">
              <strong>
                {result.shipment.carrier}
                {result.shipment.trackingCode ? ` · ${result.shipment.trackingCode}` : ""}
              </strong>
              {result.shipment.trackingCode && (
                <button
                  type="button"
                  className="track__copy"
                  onClick={() => void copyCode(result.shipment!.trackingCode!)}
                  aria-label={copied ? "Código de rastreio copiado" : "Copiar código de rastreio"}
                >
                  {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copied ? "Copiado" : "Copiar código"}
                </button>
              )}
              {result.shipment.trackingUrl ? (
                <a className="track__carrier-link" href={result.shipment.trackingUrl} target="_blank" rel="noopener noreferrer">
                  Acompanhar com a transportadora
                </a>
              ) : null}
              {result.shipment.deliveredAt ? (
                <span>Entregue em {dateBr(result.shipment.deliveredAt)}</span>
              ) : result.shipment.estimatedDelivery ? (
                <span>Previsão de entrega: {dateBr(result.shipment.estimatedDelivery)}</span>
              ) : result.shipment.estimatedDays ? (
                <span>Previsão de {result.shipment.estimatedDays} dias úteis</span>
              ) : null}
            </div>
          )}

          <ul className="track__items">
            {result.items.map((item, index) => (
              <li key={`${item.name}-${index}`}>
                <span>
                  {item.quantity}× {item.name}
                </span>
                <span>{brl(item.totalCents)}</span>
              </li>
            ))}
          </ul>

          {result.timeline.length > 0 && (
            <div className="track__timeline">
              {result.timeline.map((ev, index) => (
                <div key={`${ev.at}-${index}`} className={`track__event${index === result.timeline.length - 1 ? " track__event--latest" : ""}`}>
                  <span className="track__dot" aria-hidden="true" />
                  <div>
                    <strong>{ev.description ?? ev.label}</strong>
                    <span>{dateBr(ev.at)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          <Link href="/atendimento" className="sec-link">
            Precisa de ajuda? Falar com o atendimento
          </Link>
        </div>
      )}
    </>
  );
}
