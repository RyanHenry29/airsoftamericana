// language: TSX, file: apps/store/src/app/cart/CartItems.tsx, target: Next.js App Router
// Carrinho profissional — dark theme, dados reais, cálculo no servidor
"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ShoppingCart, Trash2 } from "lucide-react";

const API_URL = "";

type Item = {
  variantId: string;
  sku: string;
  slug: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  available: number;
  imageUrl?: string | null;
};

function brl(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function CartItems() {
  const [items, setItems] = useState<Item[]>([]);
  const [subtotal, setSubtotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [freeFromCents, setFreeFromCents] = useState(0);
  const [shipZip, setShipZip] = useState("");
  const [shipOptions, setShipOptions] = useState<Array<{ carrier: string; service: string; days: number; priceCents: number; free: boolean }>>([]);
  const [shipStatus, setShipStatus] = useState<"idle" | "busy" | "ok" | "miss">("idle");

  async function load() {
    try {
      const res = await fetch(`${API_URL}/api/cart`, { credentials: "include" });
      const json = (await res.json().catch(() => ({}))) as { items?: Item[]; subtotalCents?: number };
      setItems(json.items ?? []);
      setSubtotal(json.subtotalCents ?? 0);
    } catch {
      setError("Erro de conexão com a API.");
    } finally {
      setLoading(false);
    }
  }

  async function quoteShip(e: React.FormEvent) {
    e.preventDefault();
    const zip = shipZip.replace(/\D/g, "");
    if (zip.length !== 8) { setShipStatus("miss"); return; }
    setShipStatus("busy");
    try {
      const res = await fetch(`${API_URL}/api/shipping/quote`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ zip, items: items.map((i) => ({ variantId: i.variantId, quantity: i.quantity })) }),
      });
      const json = (await res.json().catch(() => ({}))) as { options?: typeof shipOptions };
      if (!res.ok || !json.options?.length) { setShipStatus("miss"); return; }
      setShipOptions(json.options);
      setShipStatus("ok");
    } catch { setShipStatus("miss"); }
  }

  useEffect(() => { load(); }, []);

  useEffect(() => {
    fetch(`${API_URL}/api/store/settings`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (j) setFreeFromCents(Number(j.free_shipping_from_cents ?? 0)); })
      .catch(() => {});
  }, []);

  const mutate = useCallback(async (method: string, url: string, body?: unknown) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(url, {
        method,
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = (await res.json().catch(() => ({}))) as { items?: Item[]; subtotalCents?: number; error?: { message?: string } };
      if (!res.ok) {
        setError(json.error?.message ?? "Falha ao atualizar o carrinho.");
        return;
      }
      setItems(json.items ?? []);
      setSubtotal(json.subtotalCents ?? 0);
    } catch {
      setError("Erro de conexão com a API.");
    } finally {
      setBusy(false);
    }
  }, []);

  if (loading) {
    return (
      <div className="cart-skeleton" role="status">
        <span className="sr-only">Carregando carrinho…</span>
        <div className="cart-skeleton__row" aria-hidden="true" />
        <div className="cart-skeleton__row" aria-hidden="true" />
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="cart-empty">
        <div className="cart-empty__icon" aria-hidden="true">
          <ShoppingCart size={32} strokeWidth={1.5} aria-hidden="true" />
        </div>
        <h2 className="cart-empty__title">Carrinho vazio</h2>
        <p className="cart-empty__text">Você ainda não adicionou nenhum item. Navegue pelo catálogo e monte sua missão.</p>
        <Link href="/catalogo" className="btn-primary min-h-[44px]">CATÁLOGO</Link>
      </div>
    );
  }

  const blocked = items.some((i) => i.available < i.quantity);

  return (
    <div className="cart">
      {error && <p className="cart__error" role="alert">{error}</p>}

      <ul className="cart__list" role="list">
        {items.map((item) => (
          <li key={item.variantId} className="cart__item">
            <div className="cart__item-media">
              {item.imageUrl ? (
                <Image
                  src={item.imageUrl}
                  alt=""
                  width={80}
                  height={80}
                  className="cart__item-img"
                />
              ) : (
                <div className="cart__item-img cart__item-img--empty" aria-hidden="true">
                  {item.name.slice(0, 2).toUpperCase()}
                </div>
              )}
            </div>

            <div className="cart__item-info">
              <Link href={`/${item.slug}`} className="cart__item-title">{item.name}</Link>
              <p className={`cart__item-meta${item.available < item.quantity ? " cart__item-meta--warn" : ""}`}>
                SKU {item.sku} · {" "}
                {item.available <= 0
                  ? "Esgotado no momento"
                  : item.available < item.quantity
                    ? `Só ${item.available} un. disponíveis`
                    : `${item.available} un. em estoque`}
              </p>
            </div>

            <div className="cart__item-qty" role="group" aria-label={`Quantidade de ${item.name}`}>
              <button
                type="button"
                disabled={busy || item.quantity <= 1}
                onClick={() => mutate("PATCH", `${API_URL}/api/cart/items/${item.variantId}`, { quantity: item.quantity - 1 })}
                className="cart__qty-btn"
                aria-label={`Diminuir quantidade de ${item.name}`}
              >
                <span aria-hidden="true">−</span>
              </button>
              <span className="cart__qty-value" aria-live="polite" aria-atomic="true">{item.quantity}</span>
              <button
                type="button"
                disabled={busy || item.quantity >= item.available}
                onClick={() => mutate("PATCH", `${API_URL}/api/cart/items/${item.variantId}`, { quantity: item.quantity + 1 })}
                className="cart__qty-btn"
                aria-label={`Aumentar quantidade de ${item.name}`}
              >
                <span aria-hidden="true">+</span>
              </button>
            </div>

            <div className="cart__item-total">
              <p className="cart__item-price">{brl(item.totalCents)}</p>
              <button
                type="button"
                disabled={busy}
                onClick={() => mutate("DELETE", `${API_URL}/api/cart/items/${item.variantId}`)}
                className="cart__remove-btn"
                aria-label={`Remover ${item.name}`}
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </div>
          </li>
        ))}
      </ul>

      <div className="cart__summary">
        <div className="cart__summary-row">
          <span className="cart__summary-label">Subtotal</span>
          <strong className="cart__summary-value" aria-live="polite" aria-atomic="true">{brl(subtotal)}</strong>
        </div>

        {freeFromCents > 0 && (
          <div className="cart__freebar">
            <p className="cart__freebar-text" aria-live="polite">
              {subtotal >= freeFromCents
                ? "Você ganhou frete grátis nesta compra"
                : `Faltam ${brl(freeFromCents - subtotal)} para frete grátis`}
            </p>
            <div
              className="cart__freebar-track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={freeFromCents}
              aria-valuenow={Math.min(subtotal, freeFromCents)}
              aria-label="Progresso para frete grátis"
            >
              <div className="cart__freebar-fill" style={{ width: `${Math.min(100, Math.round((subtotal / freeFromCents) * 100))}%` }} />
            </div>
          </div>
        )}

        <form className="cart__coupon" onSubmit={quoteShip}>
          <label className="sr-only" htmlFor="cart-cep">CEP para calcular o frete</label>
          <input
            id="cart-cep"
            type="text"
            inputMode="numeric"
            autoComplete="postal-code"
            spellCheck={false}
            placeholder="CEP"
            value={shipZip}
            onChange={(e) => setShipZip(e.target.value)}
            className="cart__coupon-input min-h-[44px] text-[1rem]!"
            disabled={busy}
            aria-invalid={shipStatus === "miss" || undefined}
            aria-describedby={shipStatus === "miss" ? "cart-cep-error" : undefined}
          />
          <button type="submit" className="btn-primary cart__coupon-btn" disabled={busy || shipZip.replace(/\D/g, "").length !== 8}>
            CALCULAR FRETE
          </button>
        </form>
        {shipStatus === "busy" && <p className="cart__note" role="status">Calculando frete…</p>}
        {shipStatus === "miss" && (
          <p id="cart-cep-error" className="cart__error" role="alert">CEP inválido ou sem opções de entrega. Confira e tente de novo.</p>
        )}
        {shipStatus === "ok" && (
          <ul className="cart__shipopts" aria-live="polite">
            {shipOptions.map((o) => (
              <li key={`${o.carrier}-${o.service}`} className="cart__shipopt">
                <span>{o.carrier} · {o.service}</span>
                <span>{o.service === "Retirar na loja" ? "retire na loja" : `${o.days} ${o.days === 1 ? "dia útil" : "dias úteis"}`}</span>
                <strong>{o.free ? "Grátis" : brl(o.priceCents)}</strong>
              </li>
            ))}
          </ul>
        )}

        <form className="cart__coupon" onSubmit={(e) => { e.preventDefault(); if (!couponCode.trim()) return; mutate("POST", `${API_URL}/api/cart/coupon`, { code: couponCode.trim() }); setCouponCode(""); }}>
          <label className="sr-only" htmlFor="cart-coupon">Cupom</label>
          <input
            id="cart-coupon"
            type="text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="Código do cupom"
            value={couponCode}
            onChange={(e) => setCouponCode(e.target.value)}
            className="cart__coupon-input min-h-[44px] text-[1rem]!"
            disabled={busy}
          />
          <button type="submit" className="btn-primary cart__coupon-btn" disabled={busy || !couponCode.trim()}>
            APLICAR
          </button>
        </form>

        <p className="cart__note">Frete pelo CEP acima. Valor final confirmado no servidor ao finalizar.</p>

        {blocked && (
          <p className="cart__error" role="alert">
            Um item não tem estoque suficiente para esta quantidade. Ajuste a quantidade ou remova o item para finalizar.
          </p>
        )}

        {blocked ? (
          <button type="button" className="btn-primary cart__checkout-btn" disabled>
            FINALIZAR COMPRA
          </button>
        ) : (
          <Link href="/checkout" className="btn-primary cart__checkout-btn">
            FINALIZAR COMPRA
          </Link>
        )}
      </div>
    </div>
  );
}
