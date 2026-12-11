"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { adminJson, messageOf } from "../../../lib/api";
import { useGateRedirect } from "../../../lib/useGate";
import { Eye, EyeOff, Loader2, Pencil, Star } from "lucide-react";
import { Badge } from "../../../components/ui/badge";
import { Skeleton } from "../../../components/ui/skeleton";

type Variant = {
  id: string;
  sku: string;
  priceCents: number;
  promoPriceCents?: number | null;
  stock?: { physical: number; reserved: number; available: number; minQuantity: number };
};
type Product = {
  id: string;
  name: string;
  slug: string;
  published: boolean;
  featured: boolean;
  ageRestricted: boolean;
  categoryId?: string | null;
  imageCount?: number;
  readiness?: { ready: boolean; missing: string[] };
  variants: Variant[];
};

/** Rótulos pt-BR das verificações de prontidão (@airsoft/shared, PRODUCT_READINESS_LABELS). */
const READINESS_LABELS: Record<string, string> = {
  hasSku: "SKU",
  hasPrice: "preço",
  hasImage: "foto",
  hasDescription: "descrição",
  hasShippingData: "peso",
  hasCategory: "categoria",
  ageRuleValid: "regra de idade",
};

const PAGE_SIZE = 25;

function ProductsInner() {
  const searchParams = useSearchParams();
  const [items, setItems] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "published" | "draft">("all");
  const [readyFilter, setReadyFilter] = useState<"all" | "ready" | "blocked" | "noimage" | "nodesc" | "noweight">(
    searchParams.get("ready") === "blocked"
      ? "blocked"
      : searchParams.get("ready") === "noimage"
        ? "noimage"
        : searchParams.get("ready") === "nodesc"
          ? "nodesc"
          : searchParams.get("ready") === "noweight"
            ? "noweight"
            : "all",
  );
  const [page, setPage] = useState(1);
  useGateRedirect(failure);

  async function load() {
    setLoading(true);
    try {
      const json = await adminJson<{ items?: Product[] }>("/api/admin/products");
      setItems(json.items ?? []);
      setFailure(null);
      setError("");
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao carregar produtos."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return items.filter((p) => {
      if (statusFilter === "published" && !p.published) return false;
      if (statusFilter === "draft" && p.published) return false;
      const ready = p.readiness?.ready ?? false;
      if (readyFilter === "ready" && !ready) return false;
      if (readyFilter === "blocked" && ready) return false;
      // Mesmo predicado do contador do dashboard: publicado E sem nenhuma imagem.
      if (readyFilter === "noimage" && !(p.published && (p.imageCount ?? 0) === 0)) return false;
      // "Sem descrição"/"sem peso" usam o readiness calculado no servidor para
      // o número do cartão bater com a lista que ele abre.
      if (readyFilter === "nodesc" && !(p.published && (p.readiness?.missing ?? []).includes("hasDescription"))) return false;
      if (readyFilter === "noweight" && !(p.published && (p.readiness?.missing ?? []).includes("hasShippingData"))) return false;
      if (!term) return true;
      const hay = [p.name, p.slug, ...p.variants.map((v) => v.sku)].join(" ").toLowerCase();
      return hay.includes(term);
    });
  }, [items, q, statusFilter, readyFilter]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  function resetPage(fn: () => void) {
    fn();
    setPage(1);
  }

  async function toggle(id: string, field: "published" | "featured", value: boolean) {
    if (busyId) return;
    setBusyId(id);
    setError("");
    try {
      await adminJson(`/api/admin/products/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ [field]: !value }),
      });
      load();
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao atualizar o produto."));
    } finally {
      setBusyId(null);
    }
  }

  if (loading && items.length === 0) {
    return (
      <main className="px-6 pb-24">
        <div className="grid grid-cols-1 gap-4" role="status" aria-busy="true" aria-label="Carregando produtos">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      </main>
    );
  }

  if (error && items.length === 0) {
    return (
      <main className="px-6 py-24 text-center">
        <div className="font-mono font-black text-6xl uppercase tracking-tighter text-destructive mb-6">
          ERR
        </div>
        <h1 className="font-display font-black text-4xl md:text-5xl uppercase leading-none tracking-tighter text-white mb-6">
          Erro ao carregar
        </h1>
        <p className="text-muted-foreground font-mono text-xs mb-10 max-w-md mx-auto">{error}</p>
        <button type="button" className="btn-primary px-8 py-3" disabled={loading} onClick={() => void load()}>
          Tentar de novo
        </button>
      </main>
    );
  }

  return (
    <main className="px-6 pb-24">
      <div className="admin-section-head">
        <div>
          <span className="admin-section-head__kicker">Catálogo</span>
          <h1 className="admin-section-head__title">Produtos</h1>
          <p className="admin-section-head__subtitle">CRUD real · {items.length} produto(s) no sistema{filtered.length !== items.length ? ` · ${filtered.length} na filtragem` : ""}</p>
        </div>
        <div style={{ display: "flex", gap: "0.75rem" }}>
          <Link href="/products/import" className="btn-outline px-6 py-3">Importar planilha</Link>
          <Link href="/products/new" className="btn-primary px-8 py-3">NOVO PRODUTO</Link>
        </div>
      </div>

      {error ? (
        <p className="admin-notice admin-notice--err" role="alert">{error}</p>
      ) : null}

      {items.length === 0 ? (
        <div className="admin-empty">
          <div className="admin-empty__num">0</div>
          <h2 className="admin-empty__title">Nenhum produto ainda</h2>
          <p className="admin-empty__text">Cadastre o primeiro produto para a vitrine não ficar vazia. Use a importação CSV para carregar o catálogo real.</p>
          <div style={{ display: "flex", gap: "0.75rem", justifyContent: "center" }}>
            <Link href="/products/new" className="btn-primary px-8 py-3">CADASTRAR PRODUTO</Link>
            <Link href="/products/import" className="btn-outline px-8 py-3">Importar planilha</Link>
          </div>
        </div>
      ) : (
        <>
          <form className="mb-8 flex flex-wrap gap-4 items-end" onSubmit={(e) => e.preventDefault()}>
            <div className="field" style={{ flex: "1 1 260px" }}>
              <label htmlFor="prod-q">Buscar</label>
              <input
                id="prod-q"
                className="input w-full"
                placeholder="Nome, slug ou SKU…"
                value={q}
                onChange={(e) => resetPage(() => setQ(e.target.value))}
              />
            </div>
            <div className="field">
              <label htmlFor="prod-status">Status</label>
              <select id="prod-status" className="select" value={statusFilter} onChange={(e) => resetPage(() => setStatusFilter(e.target.value as typeof statusFilter))}>
                <option value="all">Todos</option>
                <option value="published">Publicados</option>
                <option value="draft">Rascunhos</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="prod-ready">Prontidão</label>
              <select id="prod-ready" className="select" value={readyFilter} onChange={(e) => resetPage(() => setReadyFilter(e.target.value as typeof readyFilter))}>
                <option value="all">Todas</option>
                <option value="ready">Pronto para venda</option>
                <option value="blocked">Bloqueado para venda</option>
                <option value="noimage">Sem foto (publicados)</option>
                <option value="nodesc">Sem descrição (publicados)</option>
                <option value="noweight">Sem peso (publicados)</option>
              </select>
            </div>
          </form>

          {pageItems.length === 0 ? (
            <div className="admin-empty">
              <h2 className="admin-empty__title">Nada neste filtro</h2>
              <p className="admin-empty__text">Ajuste a busca ou limpe os filtros para ver o catálogo completo.</p>
              <button
                type="button"
                className="btn-primary px-8 py-3"
                onClick={() => resetPage(() => { setQ(""); setStatusFilter("all"); setReadyFilter("all"); })}
              >
                LIMPAR FILTROS
              </button>
            </div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table admin-table--cards">
                <thead>
                  <tr>
                    <th>Nome</th>
                    <th>SKU</th>
                    <th>Preço</th>
                    <th>Estoque disp.</th>
                    <th>Status</th>
                    <th>Pronto p/ venda</th>
                    <th>18+</th>
                    <th>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((p) => {
                    const first = p.variants[0];
                    const effective = first ? (first.promoPriceCents ?? first.priceCents) : null;
                    const price = effective != null && effective > 0
                      ? (effective / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
                      : "—";
                    const available = p.variants.reduce((a, v) => a + (v.stock?.available ?? 0), 0);
                    const readiness = p.readiness;
                    const missingLabels = (readiness?.missing ?? []).map((k) => READINESS_LABELS[k] ?? k);
                    return (
                      <tr key={p.id} className="group">
                        <td>
                          <div className="p-name font-display font-black text-white">{p.name}</div>
                          <span className="p-slug font-mono uppercase tracking-widest text-muted-foreground block mt-1">{p.slug}</span>
                        </td>
                        <td data-label="SKU" className="font-mono text-sm font-bold text-white">{first?.sku ?? "—"}</td>
                        <td data-label="Preço" className="font-mono text-sm font-bold text-white">{price}</td>
                        <td data-label="Estoque disp." className={`font-mono text-sm font-bold ${available === 0 ? "text-destructive" : "text-white"}`}>{available}</td>
                        <td data-label="Status">
                          <span className={`font-mono text-[0.75rem] uppercase font-bold ${p.published ? "text-[#8bcf16]" : "text-muted-foreground"}`}>
                            {p.published ? "Publicado" : "Rascunho"}{p.featured ? " · Destaque" : ""}
                          </span>
                        </td>
                        <td data-label="Pronto p/ venda">
                          {readiness?.ready ? (
                            <Badge variant="success" size="sm">Pronto</Badge>
                          ) : missingLabels.length ? (
                            <Badge
                              variant="warning"
                              size="sm"
                              title={`Falta para vender: ${missingLabels.join(", ")}`}
                            >
                              Falta {missingLabels[0]}{missingLabels.length > 1 ? ` +${missingLabels.length - 1}` : ""}
                            </Badge>
                          ) : (
                            <Badge variant="destructive" size="sm">Bloqueado</Badge>
                          )}
                        </td>
                        <td data-label="18+">
                          <Badge variant={p.ageRestricted ? "warning" : "success"}>
                            {p.ageRestricted ? "Sim" : "Não"}
                          </Badge>
                        </td>
                        <td data-label="Ações">
                          <div className="flex flex-wrap gap-2">
                          <Link href={`/products/${p.id}`} className="inline-flex items-center gap-1.5 font-mono text-[0.75rem] uppercase font-bold min-h-11 py-1 px-3 border border-[#111] text-muted-foreground hover:border-[#8bcf16] hover:text-[#8bcf16] transition-colors"><Pencil size={12} aria-hidden="true" /> Editar</Link>
                          <button
                            type="button"
                            className="inline-flex items-center gap-1.5 font-mono text-[0.75rem] uppercase font-bold min-h-11 py-1 px-3 border border-[#111] text-muted-foreground hover:border-[#8bcf16] hover:text-[#8bcf16] transition-colors"
                            onClick={() => { if (p.published && !confirm("Despublicar este produto?")) return; toggle(p.id, "published", p.published); }}
                            disabled={busyId !== null}
                          >
                            {busyId === p.id ? <Loader2 className="animate-spin" size={12} aria-hidden="true" /> : p.published ? <EyeOff size={12} aria-hidden="true" /> : <Eye size={12} aria-hidden="true" />} {p.published ? "Despublicar" : "Publicar"}
                          </button>
                          <button
                            type="button"
                            className="inline-flex items-center gap-1.5 font-mono text-[0.75rem] uppercase font-bold min-h-11 py-1 px-3 border border-[#111] text-muted-foreground hover:border-[#8bcf16] hover:text-[#8bcf16] transition-colors"
                            onClick={() => toggle(p.id, "featured", p.featured)}
                            disabled={busyId !== null}
                          >
                            {busyId === p.id ? <Loader2 className="animate-spin" size={12} aria-hidden="true" /> : <Star size={12} aria-hidden="true" fill={p.featured ? "currentColor" : "none"} />} {p.featured ? "Sem destaque" : "Destacar"}
                          </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {pageCount > 1 ? (
            <div className="mt-6 flex flex-wrap items-center gap-4">
              <button type="button" className="btn-secondary px-6 py-2" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>
                Anterior
              </button>
              <span className="min-w-0 font-mono text-xs text-muted-foreground">Página {currentPage} de {pageCount} · {filtered.length} produto(s)</span>
              <button type="button" className="btn-secondary px-6 py-2" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>
                Próxima
              </button>
            </div>
          ) : null}
        </>
      )}
    </main>
  );
}

export default function ProductsPage() {
  return (
    <Suspense
      fallback={
        <main className="px-6 pb-24">
          <div role="status" aria-busy="true" aria-label="Carregando produtos"><Skeleton className="h-24 w-full" /></div>
        </main>
      }
    >
      <ProductsInner />
    </Suspense>
  );
}
