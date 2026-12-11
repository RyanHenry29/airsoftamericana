// language: TSX, file: apps/store/src/app/[slug]/ShippingQuote.tsx, target: Next.js App Router
// Calculadora de frete por CEP na PDP — consulta a API real de cotação.
"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Truck } from "lucide-react";
import { useBuySelection } from "./AddToCart";

const API_URL = "";

type Option = {
  carrier: string;
  service: string;
  days: number;
  priceCents: number;
  free: boolean;
};

function brl(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function ShippingQuote({
  variantId,
  subtotalCents,
  weightGrams,
  freeShippingFrom,
}: {
  variantId: string;
  subtotalCents: number;
  weightGrams: number;
  freeShippingFrom: number;
}) {
  const [zip, setZip] = useState("");
  const [options, setOptions] = useState<Option[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Valores reais da seleção: o AddToCart publica variante/quantidade via
  // contexto; as props seguem como fallback (SSR/primeira pintura/sem provider).
  const buySelection = useBuySelection()?.selection ?? null;
  const effVariantId = buySelection?.variantId || variantId;
  const effQuantity = buySelection?.quantity ?? 1;
  const effSubtotalCents = buySelection?.subtotalCents ?? subtotalCents;

  // Trocou variante/quantidade/subtotal: a cotação anterior não vale mais —
  // limpa opções/erro (o CEP digitado fica) e a próxima cotação usa os valores
  // novos. A nota de frete grátis recalcula sozinha via effSubtotalCents.
  const prevSelectionRef = useRef({ variantId: effVariantId, quantity: effQuantity, subtotalCents: effSubtotalCents });
  useEffect(() => {
    const prev = prevSelectionRef.current;
    if (prev.variantId === effVariantId && prev.quantity === effQuantity && prev.subtotalCents === effSubtotalCents) return;
    prevSelectionRef.current = { variantId: effVariantId, quantity: effQuantity, subtotalCents: effSubtotalCents };
    setOptions(null);
    setError("");
  }, [effVariantId, effQuantity, effSubtotalCents]);

  async function quote(e: React.FormEvent) {
    e.preventDefault();
    const digits = zip.replace(/\D/g, "");
    if (digits.length !== 8) {
      setError("Digite um CEP válido com 8 dígitos.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${API_URL}/api/shipping/quote`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          zip: digits,
          subtotalCents: effSubtotalCents,
          items: [{ variantId: effVariantId, quantity: effQuantity }],
        }),
      });
      const json = (await res.json()) as { options?: Option[]; error?: { message?: string } };
      if (!res.ok || !json.options) {
        setError(json.error?.message ?? "Não foi possível calcular o frete.");
        setOptions(null);
        return;
      }
      setOptions(json.options);
    } catch {
      setError("Erro de conexão com a API.");
    } finally {
      setBusy(false);
    }
  }

  const qualifiesFree = freeShippingFrom > 0 && effSubtotalCents >= freeShippingFrom;

  return (
    <div className="ship">
      <form onSubmit={quote} className="ship__form">
        <label htmlFor="cep-pdp" className="ship__label">
          <Truck size={16} aria-hidden="true" />
          Calcular frete e prazo
        </label>
        <div className="ship__row">
          <input
            id="cep-pdp"
            value={zip}
            onChange={(e) => setZip(e.target.value)}
            placeholder="00000-000"
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={9}
            className="ship__input"
            style={{ minHeight: 44 }}
          />
          <button type="submit" className="btn-primary btn-sm" disabled={busy} style={{ minHeight: 44 }} aria-busy={busy}>
            {busy ? (
              <>
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                <span className="sr-only">Calculando frete</span>
              </>
            ) : (
              "Calcular"
            )}
          </button>
        </div>
        {error && <p className="ship__error" role="alert">{error}</p>}
        {qualifiesFree && (
          <p className="ship__note">Seu pedido já garante frete grátis nesta compra.</p>
        )}
      </form>

      <div aria-live="polite" aria-atomic="true">
        {options && (
          <ul className="ship__options" aria-label="Opções de frete">
            {options.map((o) => (
              <li key={`${o.carrier}-${o.service}`} className="ship__option">
                <span className="ship__carrier">
                  {o.carrier} <strong>{o.service}</strong>
                </span>
                <span className="ship__days">
                  {o.service === "Retirar na loja" ? "retire na loja" : `${o.days} ${o.days === 1 ? "dia útil" : "dias úteis"}`}
                </span>
                <span className="ship__price">{o.free ? "Grátis" : brl(o.priceCents)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
