"use client";

import { Skeleton } from "../../../components/ui/skeleton";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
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

type Chip = "all" | "low" | "out" | "in";

const MOVEMENT_KINDS = [
  { value: "entrada", label: "Entrou estoque", hint: "comprei ou recebi" },
  { value: "saida", label: "Saiu estoque", hint: "vendi, quebrou ou perdi" },
  { value: "ajuste", label: "Corrigir contagem", hint: "contei e o número certo é outro" },
] as const;

const REASON_PRESETS = ["Compra do fornecedor", "Chegou reposição", "Devolução de cliente", "Avaria / produto quebrado", "Inventário físico (contagem)", "Acerto de cadastro"];

const PAGE_SIZE = 25;

function InventoryInner() {
  const searchParams = useSearchParams();
  const filterParam = searchParams.get("filter");
  const [chip, setChip] = useState<Chip>(
    filterParam === "low-stock" ? "low" : filterParam === "out-of-stock" ? "out" : "all",
  );
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pickText, setPickText] = useState("");
  const [pickOpen, setPickOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);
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
      // Carrega tudo uma vez; busca e recortes são da tela (rápidos, sem
      // nova ida ao servidor a cada letra digitada).
      const inv = await adminJson<{ items?: InventoryItem[] }>("/api/admin/inventory");
      setItemsState({ kind: "ready", items: Array.isArray(inv.items) ? inv.items : [] });
      setFailure(null);
    } catch (e) {
      setFailure(e);
      setItemsState({ kind: "error", message: messageOf(e, "Falha ao carregar o saldo de estoque.") });
    }
  }, []);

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

  const selectedItem = useMemo(
    () => (itemsState.kind === "ready" ? itemsState.items.find((i) => i.variantId === form.variantId) : undefined),
    [itemsState, form.variantId],
  );

  const suggestions = useMemo(() => {
    if (itemsState.kind !== "ready") return [];
    const term = pickText.trim().toLowerCase();
    const pool = term
      ? itemsState.items.filter((i) => `${i.sku} ${i.name}`.toLowerCase().includes(term))
      : itemsState.items;
    return pool.slice(0, 8);
  }, [itemsState, pickText]);

  function pickItem(item: InventoryItem, type?: string) {
    setForm((f) => ({ ...f, variantId: item.variantId, ...(type ? { type } : {}) }));
    setPickText(`${item.sku} — ${item.name}`);
    setPickOpen(false);
    setError("");
  }

  function quickEntrada(item: InventoryItem) {
    pickItem(item, "entrada");
    setForm((f) => ({ ...f, quantity: 1 }));
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => qtyRef.current?.focus(), 350);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!form.variantId || !selectedItem) { setError("Escolha o produto na busca acima."); return; }
    if (!form.reason.trim() || form.reason.trim().length < 3) { setError("Escreva o motivo (ex.: compra do fornecedor)."); return; }
    const qty = Math.max(1, Math.round(Number(form.quantity) || 1));
    const afterPhysical =
      form.type === "ajuste" ? qty : form.type === "saida" ? selectedItem.physical - qty : selectedItem.physical + qty;
    setBusy(true); setError(""); setNotice("");
    try {
      await adminJson("/api/admin/inventory/movements", {
        method: "POST",
        body: JSON.stringify({
          variantId: form.variantId,
          type: form.type,
          quantity: qty,
          reason: form.reason.trim(),
        }),
      });
      setNotice(
        `Estoque atualizado: ${selectedItem.sku} agora tem ${afterPhysical} unidade(s) no estoque (${afterPhysical - selectedItem.reserved} para vender).`,
      );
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

  const visible = items.filter((i) => {
    if (chip === "low" && !(i.available > 0 && i.available <= (i.minQuantity ?? 0))) return false;
    if (chip === "out" && i.available > 0) return false;
    if (chip === "in" && i.available <= 0) return false;
    const t = query.trim().toLowerCase();
    if (t && !`${i.sku} ${i.name}`.toLowerCase().includes(t)) return false;
    return true;
  });
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageItems = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const kindLabel = MOVEMENT_KINDS.find((k) => k.value === form.type)?.label ?? "Registrar";

  return (
    <main className="px-6 pb-24">
      <div className="admin-section-head">
        <div>
          <span className="admin-section-head__kicker">Operação</span>
          <h1 className="admin-section-head__title">Estoque</h1>
          <p className="admin-section-head__subtitle">Quanto você tem de cada produto. Busque, registre a entrada ou saída e veja o histórico abaixo.</p>
        </div>
      </div>
      {error ? (
        <p className="admin-notice admin-notice--err" role="alert">{error}</p>
      ) : null}
      {notice ? (
        <p className="admin-notice admin-notice--ok">{notice}</p>
      ) : null}

      <div className="admin-grid" aria-label="Resumo do estoque">
        <div className="admin-card">
          <span className="admin-card__kicker">Para vender</span>
          <div className="admin-card__value">{derivedSummary.available}</div>
          <span className="admin-card__sub">unidades que dá para vender</span>
        </div>
        <div className="admin-card">
          <span className="admin-card__kicker">Em pedidos</span>
          <div className="admin-card__value">{derivedSummary.reserved}</div>
          <span className="admin-card__sub">separado para clientes</span>
        </div>
        <div className="admin-card">
          <span className="admin-card__kicker">No estoque</span>
          <div className="admin-card__value">{derivedSummary.onHand}</div>
          <span className="admin-card__sub">total guardado</span>
        </div>
        <div className="admin-card">
          <span className="admin-card__kicker">Acabando</span>
          <div className="admin-card__value">{derivedSummary.lowStock}</div>
          <span className="admin-card__sub">perto do mínimo</span>
        </div>
        <div className="admin-card">
          <span className="admin-card__kicker">Esgotados</span>
          <div className="admin-card__value">{derivedSummary.outOfStock}</div>
          <span className="admin-card__sub">sem unidade para vender</span>
        </div>
      </div>

      <form ref={formRef} onSubmit={submit} className="admin-form grid grid-cols-1 md:grid-cols-2 gap-4 mb-12">
        <div className="field md:col-span-2" style={{ position: "relative" }}>
          <label htmlFor="inv-pick">Qual produto?</label>
          <input
            id="inv-pick"
            className="input w-full"
            value={pickText}
            placeholder="Busque pelo código (SKU) ou pelo nome…"
            autoComplete="off"
            onChange={(e) => {
              setPickText(e.target.value);
              setPickOpen(true);
              if (form.variantId) setForm((f) => ({ ...f, variantId: "" }));
            }}
            onFocus={() => setPickOpen(true)}
            onBlur={() => window.setTimeout(() => setPickOpen(false), 150)}
          />
          {pickOpen && suggestions.length > 0 ? (
            <ul className="absolute z-30 left-0 right-0 mt-1 border border-[#222] bg-[#0a0a0a] max-h-64 overflow-auto list-none" style={{ padding: 0, margin: "0.25rem 0 0" }}>
              {suggestions.map((i) => (
                <li key={i.variantId}>
                  <button
                    type="button"
                    className="w-full text-left px-3 py-2 hover:bg-[#141714]"
                    onMouseDown={(e) => { e.preventDefault(); pickItem(i); }}
                  >
                    <span className="font-mono text-xs text-white font-bold">{i.sku}</span>{" "}
                    <span className="font-mono text-xs text-muted-foreground">— {i.name} · para vender: {i.available}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {selectedItem ? (
            <p className="font-mono text-[0.75rem] text-[#8bcf16] mt-1">
              Selecionado: {selectedItem.sku} · no estoque: {selectedItem.physical} · para vender: {selectedItem.available}
            </p>
          ) : (
            <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Digite parte do código ou do nome e escolha na lista.</p>
          )}
        </div>

        <fieldset className="field md:col-span-2" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="font-mono text-[0.75rem] uppercase tracking-widest text-muted-foreground mb-2">O que aconteceu?</legend>
          <div className="flex flex-wrap gap-2">
            {MOVEMENT_KINDS.map((k) => (
              <label
                key={k.value}
                className={`inv-kind cursor-pointer border px-3 py-2${form.type === k.value ? " inv-kind--on" : ""}`}
              >
                <input
                  type="radio"
                  name="inv-kind"
                  className="sr-only"
                  checked={form.type === k.value}
                  onChange={() => setForm((f) => ({ ...f, type: k.value }))}
                />
                <span className="inv-kind__title font-bold text-sm block">{k.label}</span>
                <span className="inv-kind__hint font-mono text-[0.75rem] block">{k.hint}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="field">
          <label htmlFor="inv-qty">{form.type === "ajuste" ? "Quantidade certa agora" : "Quantas unidades?"}</label>
          <input
            id="inv-qty"
            ref={qtyRef}
            className="input w-full"
            type="number"
            min={1}
            value={form.quantity}
            onChange={e => setForm({ ...form, quantity: Number(e.target.value) })}
          />
          {form.type === "ajuste" ? (
            <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">O número que você contou no estoque — ele substitui o atual.</p>
          ) : null}
        </div>
        <div className="field">
          <label htmlFor="inv-reason">Motivo (obrigatório)</label>
          <input
            id="inv-reason"
            className="input w-full"
            required
            minLength={3}
            list="inv-reasons"
            value={form.reason}
            onChange={e => setForm({ ...form, reason: e.target.value })}
            placeholder="Ex.: compra do fornecedor"
          />
          <datalist id="inv-reasons">
            {REASON_PRESETS.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </div>
        <div className="md:col-span-2 flex justify-end">
          <button type="submit" className="btn-primary px-8 py-3" disabled={busy || itemsState.kind !== "ready" || !selectedItem}>
            {busy ? "Registrando…" : kindLabel}
          </button>
        </div>
      </form>

      <section className="mb-12" aria-label="Quanto tem de cada produto">
        <h2 className="admin-section-head__kicker" style={{ marginBottom: "0.5rem", display: "block" }}>Quanto tem de cada produto</h2>

        <div className="flex flex-wrap items-end gap-3 mb-4">
          <div className="field" style={{ flex: "1 1 240px" }}>
            <label htmlFor="inv-search">Buscar produto</label>
            <input
              id="inv-search"
              className="input w-full"
              value={query}
              placeholder="Código (SKU) ou nome…"
              onChange={(e) => { setQuery(e.target.value); setPage(1); }}
            />
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Mostrar">
            {([
              { value: "all", label: "Todos" },
              { value: "in", label: "Com estoque" },
              { value: "low", label: "Acabando" },
              { value: "out", label: "Esgotados" },
            ] as Array<{ value: Chip; label: string }>).map((c) => (
              <button
                key={c.value}
                type="button"
                onClick={() => { setChip(c.value); setPage(1); }}
                className={`font-mono text-[0.75rem] uppercase font-bold px-3 py-2 border transition-colors ${
                  chip === c.value ? "bg-[#8bcf16] text-black border-[#8bcf16]" : "border-[#222] text-muted-foreground hover:border-[#8bcf16] hover:text-[#8bcf16]"
                }`}
                aria-pressed={chip === c.value}
              >
                {c.label}
              </button>
            ))}
          </div>
          <span className="font-mono text-[0.75rem] text-muted-foreground pb-2">{visible.length} produto(s)</span>
        </div>

        {itemsState.kind === "loading" ? (
          <div role="status" aria-busy="true" aria-label="Carregando saldo"><Skeleton className="h-16 w-full" /></div>
        ) : itemsState.kind === "error" ? (
          <SectionError message={itemsState.message} onRetry={() => void loadItems()} />
        ) : visible.length === 0 ? (
          <div className="admin-empty">
            <p className="text-muted-foreground font-mono text-xs">
              {items.length === 0
                ? "Nenhum produto com estoque cadastrado ainda."
                : "Nada neste recorte — limpe a busca ou escolha outro filtro acima."}
            </p>
          </div>
        ) : (
          <>
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Produto</th>
                    <th>Para vender</th>
                    <th>No estoque</th>
                    <th>Em pedidos</th>
                    <th>Mínimo</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((i) => {
                    const isLow = i.available > 0 && i.available <= (i.minQuantity ?? 0);
                    const isOut = i.available <= 0;
                    return (
                      <tr key={i.variantId} className="border-b border-[#111]">
                        <td className="p-3">
                          <div className="font-mono text-sm text-white">{i.name}</div>
                          <div className="font-mono text-[0.7rem] text-muted-foreground">{i.sku}</div>
                        </td>
                        <td className={`p-3 font-mono text-sm font-bold ${isOut ? "text-destructive" : isLow ? "text-[#fbbf24]" : "text-[#8bcf16]"}`}>{i.available}</td>
                        <td className="p-3 font-mono text-sm text-white">{i.physical}</td>
                        <td className="p-3 font-mono text-sm text-muted-foreground">{i.reserved}</td>
                        <td className="p-3 font-mono text-xs text-muted-foreground">{i.minQuantity ?? 0}</td>
                        <td className="p-3">
                          <button
                            type="button"
                            className="font-mono text-[0.75rem] uppercase font-bold py-1 px-3 border border-[#111] text-muted-foreground hover:border-[#8bcf16] hover:text-[#8bcf16] transition-colors"
                            onClick={() => quickEntrada(i)}
                          >
                            Dar entrada
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {pageCount > 1 ? (
              <div className="mt-4 flex flex-wrap items-center gap-4">
                <button type="button" className="btn-secondary px-5 py-2" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>
                  Anterior
                </button>
                <span className="min-w-0 font-mono text-xs text-muted-foreground">Página {currentPage} de {pageCount}</span>
                <button type="button" className="btn-secondary px-5 py-2" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>
                  Próxima
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>

      <section aria-label="Movimentos recentes">
        <h2 className="admin-section-head__kicker" style={{ marginBottom: "0.5rem", display: "block" }}>Movimentos recentes</h2>
        {movementsState.kind === "loading" ? (
          <div role="status" aria-busy="true" aria-label="Carregando movimentações"><Skeleton className="h-16 w-full" /></div>
        ) : movementsState.kind === "error" ? (
          <SectionError message={movementsState.message} onRetry={() => void loadMovements()} />
        ) : movements.length === 0 ? (
          <div className="admin-empty">
            <p className="text-muted-foreground font-mono text-xs">Nenhuma movimentação registrada</p>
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
                    <td className="p-3 font-mono text-[0.75rem] text-muted-foreground">{m.createdAt ? new Date(m.createdAt).toLocaleString("pt-BR") : "—"}</td>
                    <td className="p-3 font-mono text-xs uppercase text-white">
                      {m.type === "entrada" ? "Entrou" : m.type === "saida" ? "Saiu" : m.type === "ajuste" ? "Correção" : m.type === "reserva" ? "Em pedido" : m.type === "transferencia" ? "Transferência" : m.type}
                    </td>
                    <td className="p-3 font-mono text-sm text-white">
                      {m.type === "entrada" || m.type === "transferencia" ? `+${m.quantity}` : m.type === "saida" ? `−${m.quantity}` : m.quantity}
                    </td>
                    <td className="p-3 font-mono text-xs text-muted-foreground">{m.beforePhysical ?? "—"} → {m.afterPhysical ?? "—"}</td>
                    <td className="p-3 font-mono text-xs text-muted-foreground">{m.reason || "—"}</td>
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
          <div role="status" aria-busy="true" aria-label="Carregando estoque"><Skeleton className="h-24 w-full" /></div>
        </main>
      }
    >
      <InventoryInner />
    </Suspense>
  );
}
