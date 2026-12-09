// language: TSX, file: apps/store/src/app/rastreamento/TrackForm.tsx, target: Next.js App Router
// Consulta de rastreamento: número do pedido + e-mail.
"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2, PackageSearch, Copy, Check } from "lucide-react";
import { orderStatusLabel } from "@airsoft/shared";

const API_URL = "";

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

/** Passos visíveis do acompanhamento pós-pagamento (fonte única: @airsoft/shared). */
const TRACK_STEPS = ["Pagamento aprovado", "Em separação", "Enviado", "Entregue"] as const;

function trackingStep(status: string): number {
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

  async function track(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setResult(null);
    setCopied(false);
    try {
      const res = await fetch(
        `${API_URL}/api/store/orders/track?number=${encodeURIComponent(number)}&email=${encodeURIComponent(email)}`,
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

  const step = result ? trackingStep(result.order.status) : 0;
  const visibleSteps = step > 0 ? TRACK_STEPS.slice(0, step) : [];

  return (
    <>
      <form onSubmit={track} className="track__form">
        <div>
          <label htmlFor="track-number">Número do pedido</label>
          <input
            id="track-number"
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            placeholder="AA-2026-0001"
            required
          />
        </div>
        <div>
          <label htmlFor="track-email">E-mail da compra</label>
          <input
            id="track-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="voce@email.com"
            required
          />
        </div>
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? <Loader2 size={16} className="animate-spin" /> : <PackageSearch size={16} />}
          Consultar
        </button>
      </form>

      {error && <p className="track__error">{error}</p>}

      {result && (
        <div className="track__result">
          <div className="track__head">
            <div>
              <span className="sec-kicker">Pedido {result.order.number}</span>
              <p className="track__status">{result.order.statusLabel}</p>
            </div>
            <span className="track__total">{brl(result.order.totalCents)}</span>
          </div>

          {visibleSteps.length > 0 && (
            <ol className="track__steps" aria-label={`Pedido ${result.order.number}: ${visibleSteps.length} de ${TRACK_STEPS.length} concluída(s)`}>
              {TRACK_STEPS.map((label, i) => {
                const isLast = i === visibleSteps.length - 1;
                const state = isLast && step < TRACK_STEPS.length ? "current" : "done";
                return (
                  <li key={label} className={`track__step track__step--${state}`} aria-current={isLast && state === "current" ? "step" : undefined}>
                    {label}
                  </li>
                );
              })}
            </ol>
          )}

          {result.shipment && (
            <div className="track__shipment">
              <strong>
                {result.shipment.carrier}
                {result.shipment.trackingCode ? ` · ${result.shipment.trackingCode}` : ""}
              </strong>
              {result.shipment.trackingCode && (
                <button type="button" className="track__copy" onClick={() => void copyCode(result.shipment!.trackingCode!)}>
                  {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "Copiado" : "Copiar código"}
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
