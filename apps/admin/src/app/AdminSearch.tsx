// language: TSX, file: apps/admin/src/app/AdminSearch.tsx, target: Next.js admin
// Busca global do painel: produtos (nome/SKU), pedidos (número/cliente) e
// clientes (nome/e-mail) sem sair da tela. "/" foca, Esc fecha, Enter abre o
// primeiro resultado. Produtos/pedidos vêm das listas admin já existentes
// (cache em memória da sessão); clientes usam a busca do servidor (?q=).
"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CornerDownLeft, Package, Search, ShoppingBag, Users } from "lucide-react";
import { adminJson } from "../lib/api";

type ProductHit = { id: string; name: string; sku: string };
type OrderHit = { id: string; number: string; customerName: string; status: string };
type CustomerHit = { id: string; name: string; email: string };

let productsCache: Promise<ProductHit[]> | null = null;
let ordersCache: Promise<OrderHit[]> | null = null;

function norm(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

export function AdminSearch() {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [products, setProducts] = useState<ProductHit[]>([]);
  const [orders, setOrders] = useState<OrderHit[]>([]);
  const [customers, setCustomers] = useState<CustomerHit[]>([]);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if (e.key === "/" && !typing) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setProducts([]);
      setOrders([]);
      setCustomers([]);
      return;
    }
    let alive = true;
    const t = setTimeout(async () => {
      const needle = norm(term);
      try {
        productsCache ??= adminJson<{ items?: Array<{ id: string; name: string; variants?: Array<{ sku?: string }> }> }>(
          "/api/admin/products",
        ).then((j) =>
          (j.items ?? []).map((p) => ({ id: p.id, name: p.name, sku: p.variants?.[0]?.sku ?? "" })),
        );
        ordersCache ??= adminJson<{ items?: OrderHit[] }>("/api/admin/orders").then((j) => j.items ?? []);
        const [prodAll, ordAll, cust] = await Promise.all([
          productsCache,
          ordersCache,
          adminJson<{ items?: CustomerHit[] }>(`/api/admin/customers?q=${encodeURIComponent(term)}`).catch(() => ({ items: [] })),
        ]);
        if (!alive) return;
        setProducts(
          prodAll
            .filter((p) => norm(p.name).includes(needle) || norm(p.sku).includes(needle))
            .slice(0, 6),
        );
        setOrders(
          ordAll
            .filter((o) => norm(o.number).includes(needle) || norm(o.customerName).includes(needle))
            .slice(0, 6),
        );
        setCustomers((cust.items ?? []).slice(0, 4));
        setOpen(true);
      } catch {
        if (alive) {
          setProducts([]);
          setOrders([]);
          setCustomers([]);
        }
      }
    }, 220);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);

  const hasResults = products.length + orders.length + customers.length > 0;
  const firstHref =
    products[0] ? `/products/${products[0].id}` : orders[0] ? `/orders/${orders[0].id}` : customers[0] ? "/customers" : null;

  return (
    <div className="admin-search" ref={wrapRef}>
      <div className="admin-search__field">
        <Search size={16} aria-hidden="true" className="admin-search__icon" />
        <input
          ref={inputRef}
          className="input admin-search__input"
          type="search"
          value={q}
          placeholder="Buscar produto, pedido ou cliente…  ( / )"
          aria-label="Buscar no painel"
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
            if (e.key === "Enter" && firstHref) {
              e.preventDefault();
              window.location.href = firstHref;
            }
          }}
        />
      </div>
      {open && q.trim().length >= 2 && (
        <div className="admin-search__panel" role="listbox" aria-label="Resultados da busca">
          {!hasResults ? (
            <p className="admin-search__empty">Nada encontrado para “{q.trim()}”.</p>
          ) : (
            <>
              {products.length > 0 && (
                <div className="admin-search__group">
                  <span className="admin-search__group-label">
                    <Package size={12} aria-hidden="true" /> Produtos
                  </span>
                  {products.map((p) => (
                    <Link key={p.id} href={`/products/${p.id}`} className="admin-search__item" onClick={() => setOpen(false)}>
                      <span>{p.name}</span>
                      {p.sku ? <span className="admin-search__meta">{p.sku}</span> : null}
                    </Link>
                  ))}
                </div>
              )}
              {orders.length > 0 && (
                <div className="admin-search__group">
                  <span className="admin-search__group-label">
                    <ShoppingBag size={12} aria-hidden="true" /> Pedidos
                  </span>
                  {orders.map((o) => (
                    <Link key={o.id} href={`/orders/${o.id}`} className="admin-search__item" onClick={() => setOpen(false)}>
                      <span>
                        {o.number} · {o.customerName}
                      </span>
                      <span className="admin-search__meta">{o.status}</span>
                    </Link>
                  ))}
                </div>
              )}
              {customers.length > 0 && (
                <div className="admin-search__group">
                  <span className="admin-search__group-label">
                    <Users size={12} aria-hidden="true" /> Clientes
                  </span>
                  {customers.map((c) => (
                    <Link key={c.id} href="/customers" className="admin-search__item" onClick={() => setOpen(false)}>
                      <span>{c.name}</span>
                      <span className="admin-search__meta">{c.email}</span>
                    </Link>
                  ))}
                </div>
              )}
              <p className="admin-search__hint">
                <CornerDownLeft size={12} aria-hidden="true" /> Enter abre o primeiro resultado
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
