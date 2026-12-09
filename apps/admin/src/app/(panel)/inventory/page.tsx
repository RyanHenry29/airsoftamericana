"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { adminJson, messageOf } from "../../../lib/api";
import { useGateRedirect } from "../../../lib/useGate";

type InventoryItem = {
  id?: string;
  variantId: string;
  sku: string;
  name: string;
  physical: number;
  reserved: number;
  available: number;
  minQuantity: number;
};

type Movement = {
  id: string;
  variantId: string;
  type: string;
  quantity: number;
  beforePhysical?: number | null;
  afterPhysical?: number | null;
  beforeReserved?: number | null;
  afterReserved?: number | null;
  reason?: string | null;
  createdAt?: string;
};

type InventorySummary = {
  items: number;
  onHand: number;
  reserved: number;
  available: number;
  lowStock: number;
  outOfStock: number;
};

/**
 * Cada seção tem o próprio estado. A tela nunca fica inteira refém da
 * consulta mais lenta: saldo, movimentos e resumo carregam/há erro/vazio
 * de forma independente — lista vazia é estado válido, não loading infinito.
 */
type Section<T> =
  | { kind: "loading" }
  | { kind: "ready"; items: T[] }
  | { kind: "error"; message: string };

function SectionError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="admin-notice admin-notice--err" role="alert">
      <span>{message}</span>{" "}
      <button type="button" onClick={onRetry} className="underline font-bold">
        Tentar de novo
      </button>
    </div>
  );
}

function InventoryInner() {
  const searchParams = useSearchParams();
  const filterParam = searchParams.get("filter");
  const lowStockOnly = filterParam === "low-stock";
  const outOfStockOnly = filterParam === "out-of-stock";
  const filteredOnly = lowStockOnly || outOfStockOnly;
  const [itemsState, setItemsState] = useState<Section<InventoryItem>>({ kind: "loading" });
  const [movementsState, setMovementsState] = useState<Section<Movement>>({ kind: "loading" });
  const [summary, setSummary] = useState<InventorySummary | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ variantId: "", type: "ajuste", quantity: 1, reason: "" });
  useGateRedirect(failure);

  const loadItems = useCallback(async () => {
    setItemsState({ kind: "loading" });
    try {
      const path = lowStockOnly
        ? "/api/admin/inventory?filter=low-stock"
        : outOfStockOnly
          ? "/api/admin/inventory?filter=out-of-stock"
          : "/api/admin/inventory";
      const inv = await adminJson<{ items?: InventoryItem[] }>(path);
      setItemsState({ kind: "ready", items: Array.isArray(inv.items) ? inv.items : [] });
      setFailure(null);
    } catch (e) {
      setFailure(e);
      setItemsState({ kind: "error", message: messageOf(e, "Falha ao carregar o saldo de estoque.") });
    }
  }, [lowStockOnly, outOfStockOnly]);

  const loadMovements = useCallback(async () => {
    setMovementsState({ kind: "loading" });
    try {
      const mov = await adminJson<{ items?: Movement[] }>("/api/admin/inventory/movements?limit=50");
      setMovementsState({ kind: "ready", items: Array.isArray(mov.items) ? mov.items : [] });
      setFailure(null);
    } catch (e) {
      setFailure(e);
      setMovementsState({ kind: "error", message: messageOf(e, "Falha ao carregar as movimentações.") });
    }
  }, []);

  const loadSummary = useCallback(async () => {
    try {
      setSummary(await adminJson<InventorySummary>("/api/admin/inventory/summary"));
    } catch {
      setSummary(null); // resumo é derivado dos itens quando disponível
    }
  }, []);

  const loadAll = useCallback(() => {
    void loadItems();
    void loadMovements();
    void loadSummary();
  }, [loadItems, loadMovements, loadSummary]);

  useEffect(() => { loadAll(); }, [loadAll]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!form.variantId) { setError("Selecione uma variante/SKU."); return; }
    if (!form.reason.trim() || form.reason.trim().length < 3) { setError("Informe o motivo (mín. 3 caracteres)."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      await adminJson("/api/admin/inventory/movements", {
        method: "POST",
        body: JSON.stringify({
          variantId: form.variantId,
          type: form.type,
          quantity: Math.max(1, Math.round(Number(form.quantity) || 1)),
          reason: form.reason.trim(),
        }),
      });
      setNotice("Movimento de estoque registrado.");
      setForm((f) => ({ ...f, quantity: 1, reason: "" }));
      loadAll();
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao registrar movimento."));
    } finally { setBusy(false); }
  }

  const items = itemsState.kind === "ready" ? itemsState.items : [];
  const movements = movementsState.kind === "ready" ? movementsState.items : [];
  // Estoque baixo = ainda tem unidade, mas no limite. Zerado é esgotado —
  // regra separada, senão todo SKU sem estoque (mínimo 0) vira falso alerta.
  const low = items.filter((i) => i.available > 0 && i.available <= (i.minQuantity ?? 0));
  const out = items.filter((i) => i.available <= 0);
  const derivedSummary: InventorySummary = summary ?? {
    items: items.length,
    onHand: items.reduce((a, i) => a + i.physical, 0),
    reserved: items.reduce((a, i) => a + i.reserved, 0),
    available: items.reduce((a, i) => a + i.available, 0),
    lowStock: low.length,
    outOfStock: out.length,
  };

  return (
    <main className="px-6 pb-24">
      <div className="admin-section-head">
        <div>
          <span className="admin-section-head__kicker">Operação</span>
          <h1 className="admin-section-head__title">Estoque</h1>
          <p className="admin-section-head__subtitle">Saldo por variante, ajuste manual com motivo e histórico de movimentos. Disponível = físico − reservado.</p>
        </div>
      </div>

      {filteredOnly ? (
        <p className="admin-notice" role="status">
          Mostrando apenas {lowStockOnly ? "itens em alerta de reposição" : "itens esgotados"}.{" "}
          <Link href="/inventory" className="underline font-bold">Limpar filtro</Link>
        </p>
      ) : null}
      {error ? (
        <p className="admin-notice admin-notice--err" role="alert">{error}</p>
      ) : null}
      {notice ? (
        <p className="admin-notice admin-notice--ok">{notice}</p>
      ) : null}

      <div className="admin-grid" aria-label="Resumo do estoque">
        <div className="admin-card">
          <span className="admin-card__kicker">Disponível</span>
          <div className="admin-card__value">{derivedSummary.available}</div>
          <span className="admin-card__sub">unidades vendáveis</span>
        </div>
        <div className="admin-card">
          <span className="admin-card__kicker">Reservado</span>
          <div className="admin-card__value">{derivedSummary.reserved}</div>
          <span className="admin-card__sub">em pedidos abertos</span>
        </div>
        <div className="admin-card">
          <span className="admin-card__kicker">Físico</span>
          <div className="admin-card__value">{derivedSummary.onHand}</div>
          <span className="admin-card__sub">no estoque</span>
        </div>
        <div className="admin-card">
          <span className="admin-card__kicker">Em alerta</span>
          <div className="admin-card__value">{derivedSummary.lowStock}</div>
          <span className="admin-card__sub">no mínimo ou abaixo</span>
        </div>
        <div className="admin-card">
          <span className="admin-card__kicker">Esgotados</span>
          <div className="admin-card__value">{derivedSummary.outOfStock}</div>
          <span className="admin-card__sub">sem unidade vendável</span>
        </div>
      </div>

      <form onSubmit={submit} className="admin-form grid grid-cols-1 md:grid-cols-4 gap-4 items-end mb-12">
        <div className="field md:col-span-2">
          <label htmlFor="inv-variant">Variante / SKU</label>
          <select id="inv-variant" className="select w-full" required value={form.variantId} onChange={e => setForm({ ...form, variantId: e.target.value })}>
            <option value="">Selecione…</option>
            {items.map((i) => (
              <option key={i.variantId} value={i.variantId}>{i.sku} — {i.name} (disp. {i.available})</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="inv-type">Tipo</label>
          <select id="inv-type" className="select w-full" value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}>
            <option value="entrada">Entrada</option>
            <option value="saida">Saída</option>
            <option value="ajuste">Ajuste</option>
            <option value="transferencia">Transferência</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="inv-qty">Quantidade</label>
          <input id="inv-qty" className="input w-full" type="number" min={1} value={form.quantity} onChange={e => setForm({ ...form, quantity: Number(e.target.value) })} />
        </div>
        <div className="field md:col-span-3">
          <label htmlFor="inv-reason">Motivo (obrigatório)</label>
          <input id="inv-reason" className="input w-full" required minLength={3} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} placeholder="Ex.: inventário físico, devolução, avaria" />
        </div>
        <div className="field">
          <button type="submit" className="btn-primary px-6 py-2 w-full" disabled={busy || itemsState.kind !== "ready"}>{busy ? "Registrando…" : "Registrar movimento"}</button>
        </div>
      </form>

      <section className="mb-12" aria-label="Saldo por variante">
        <h2 className="admin-section-head__kicker" style={{ marginBottom: "0.5rem", display: "block" }}>Saldo por variante</h2>
        {itemsState.kind === "loading" ? (
          <p className="font-mono text-xs text-[#666]" role="status">Carregando saldo…</p>
        ) : itemsState.kind === "error" ? (
          <SectionError message={itemsState.message} onRetry={() => void loadItems()} />
        ) : items.length === 0 ? (
          <div className="admin-empty">
            <p className="text-[#666] font-mono text-xs">
              {lowStockOnly
                ? "Nenhum item em alerta de reposição."
                : outOfStockOnly
                  ? "Nenhum item esgotado."
                  : "Nenhum item de estoque."}
            </p>
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Variante</th>
                  <th>Físico</th>
                  <th>Reservado</th>
                  <th>Disponível</th>
                  <th>Mínimo</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => {
                  const isLow = i.available > 0 && i.available <= (i.minQuantity ?? 0);
                  const isOut = i.available <= 0;
                  return (
                    <tr key={i.variantId} className="border-b border-[#111]">
                      <td className="p-3 font-mono text-xs text-white">{i.sku}</td>
                      <td className="p-3 font-mono text-xs text-[#666]">{i.name}</td>
                      <td className="p-3 font-mono text-sm text-white">{i.physical}</td>
                      <td className="p-3 font-mono text-sm text-[#666]">{i.reserved}</td>
                      <td className={`p-3 font-mono text-sm font-bold ${isOut ? "text-[#dc2626]" : isLow ? "text-[#fbbf24]" : "text-[#8bcf16]"}`}>{i.available}</td>
                      <td className="p-3 font-mono text-xs text-[#666]">{i.minQuantity ?? 0}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-label="Movimentos recentes">
        <h2 className="admin-section-head__kicker" style={{ marginBottom: "0.5rem", display: "block" }}>Movimentos recentes</h2>
        {movementsState.kind === "loading" ? (
          <p className="font-mono text-xs text-[#666]" role="status">Carregando movimentações…</p>
        ) : movementsState.kind === "error" ? (
          <SectionError message={movementsState.message} onRetry={() => void loadMovements()} />
        ) : movements.length === 0 ? (
          <div className="admin-empty">
            <p className="text-[#666] font-mono text-xs">Nenhuma movimentação registrada</p>
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Tipo</th>
                  <th>Qtd.</th>
                  <th>Antes → Depois</th>
                  <th>Motivo</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.id} className="border-b border-[#111]">
                    <td className="p-3 font-mono text-[0.75rem] text-[#666]">{m.createdAt ? new Date(m.createdAt).toLocaleString("pt-BR") : "—"}</td>
                    <td className="p-3 font-mono text-xs uppercase text-white">{m.type}</td>
                    <td className="p-3 font-mono text-sm text-white">{m.quantity}</td>
                    <td className="p-3 font-mono text-xs text-[#666]">{m.beforePhysical ?? "—"} → {m.afterPhysical ?? "—"}</td>
                    <td className="p-3 font-mono text-xs text-[#666]">{m.reason || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}

export default function InventoryPage() {
  return (
    <Suspense
      fallback={
        <main className="px-6 pb-24">
          <p className="font-mono text-xs text-[#666]" role="status">Carregando estoque…</p>
        </main>
      }
    >
      <InventoryInner />
    </Suspense>
  );
}
