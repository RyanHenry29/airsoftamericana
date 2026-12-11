"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { adminJson, messageOf } from "../../../lib/api";
import { useGateRedirect } from "../../../lib/useGate";

type CategoryNode = {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  active: boolean;
  ageRestricted: boolean;
  position: number;
  children?: CategoryNode[];
};

type FlatCategory = CategoryNode & { depth: number };

function flatten(nodes: CategoryNode[], depth = 0): FlatCategory[] {
  return nodes.flatMap((node) => [
    { ...node, depth },
    ...flatten(node.children ?? [], depth + 1),
  ]);
}

function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export default function CategoriesPage() {
  const [items, setItems] = useState<FlatCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: "", slug: "", parentId: "", ageRestricted: false });
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: "", slug: "", ageRestricted: false });
  const [impact, setImpact] = useState<null | {
    category: { id: string; name: string; ageRestricted: boolean };
    next: boolean;
    totalProducts: number;
    affectedCount: number;
    unaffectedOwnFlagCount: number;
    sample: { id: string; name: string; slug: string }[];
    message: string;
  }>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactErr, setImpactErr] = useState("");
  useGateRedirect(failure);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const payload = await adminJson<{ items?: CategoryNode[] }>(
        "/api/admin/categories",
      );
      setItems(flatten(payload.items ?? []));
      setFailure(null);
      setError("");
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao carregar categorias."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // CAT-12: prévia de impacto ao mudar 18+ de uma categoria.
  useEffect(() => {
    if (!editingId) { setImpact(null); setImpactErr(""); setImpactLoading(false); return; }
    const current = items.find((x) => x.id === editingId);
    if (!current) { setImpact(null); return; }
    if (editForm.ageRestricted === current.ageRestricted) {
      setImpact(null);
      setImpactErr("");
      setImpactLoading(false);
      return;
    }
    let cancelled = false;
    setImpactLoading(true);
    setImpactErr("");
    (async () => {
      try {
        const data = await adminJson<typeof impact>(
          `/api/admin/categories/${editingId}/age-impact?next=${editForm.ageRestricted ? "true" : "false"}`,
        );
        if (!cancelled) setImpact(data);
      } catch (e) {
        if (!cancelled) {
          setImpact(null);
          setImpactErr(messageOf(e, "Não foi possível calcular o impacto agora."));
        }
      } finally {
        if (!cancelled) setImpactLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [editingId, editForm.ageRestricted, items]);

  const parents = useMemo(() => items.filter((c) => c.depth === 0), [items]);

  const visible = useMemo(() => {
    const t = query.trim().toLowerCase();
    if (!t) return items;
    return items.filter((c) => `${c.name} ${c.slug}`.toLowerCase().includes(t));
  }, [items, query]);

  function startEdit(c: FlatCategory) {
    setEditingId(c.id);
    setEditForm({ name: c.name, slug: c.slug, ageRestricted: c.ageRestricted });
    setError("");
  }

  async function saveEdit(id: string) {
    if (!editForm.name.trim()) { setError("Informe o nome da categoria."); return; }
    await patch(id, {
      name: editForm.name.trim(),
      slug: editForm.slug.trim() || slugify(editForm.name),
      ageRestricted: editForm.ageRestricted,
    });
    setEditingId(null);
    setNotice("Categoria atualizada.");
  }

  async function patch(id: string, body: Record<string, unknown>) {
    setError("");
    setNotice("");
    try {
      await adminJson(`/api/admin/categories/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      load();
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao atualizar a categoria."));
    }
  }

  async function remove(c: FlatCategory) {
    if (!confirm(`Excluir a categoria "${c.name}"? A exclusão é bloqueada se houver subcategorias ou produtos vinculados.`)) return;
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await adminJson(`/api/admin/categories/${c.id}`, { method: "DELETE" });
      setNotice("Categoria excluída.");
      load();
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao excluir categoria."));
    } finally { setBusy(false); }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await adminJson("/api/admin/categories", {
        method: "POST",
        body: JSON.stringify({
          name: form.name.trim(),
          slug: (form.slug.trim() || slugify(form.name)).trim(),
          parentId: form.parentId || null,
          ageRestricted: form.ageRestricted,
          active: true,
          position: 0,
        }),
      });
      setForm({ name: "", slug: "", parentId: "", ageRestricted: false });
      setNotice("Categoria criada.");
      load();
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao criar a categoria."));
    } finally {
      setBusy(false);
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

  return (
    <main className="px-6 pb-24">
      <div className="admin-section-head">
        <div>
          <span className="admin-section-head__kicker">Catálogo</span>
          <h1 className="admin-section-head__title">Categorias</h1>
          <p className="admin-section-head__subtitle">As gavetas da loja: departamentos e o que vai dentro deles. {items.length} categoria(s) em {parents.length} departamento(s).</p>
        </div>
      </div>

      {error ? (
        <p className="admin-notice admin-notice--err" role="alert">{error}</p>
      ) : null}
      {notice ? (
        <p className="admin-notice admin-notice--ok">{notice}</p>
      ) : null}

      <form
        onSubmit={create}
        className="admin-form grid grid-cols-1 md:grid-cols-12 gap-4 items-end mb-12"
      >
        <div className="field md:col-span-4">
          <label htmlFor="cat-name">Nome</label>
          <input
            id="cat-name"
            className="input w-full"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
          />
        </div>
        <div className="field md:col-span-4">
          <label htmlFor="cat-parent">Dentro de qual departamento?</label>
          <select
            id="cat-parent"
            className="select w-full"
            value={form.parentId}
            onChange={(e) => setForm({ ...form, parentId: e.target.value })}
          >
            <option value="">É um departamento novo</option>
            {parents.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Ex.: “Pistolas” dentro de “Airsoft”.</p>
        </div>
        <div className="md:col-span-2 flex items-center pb-3">
          <label className="text-sm text-[#a8ada8] inline-flex items-center min-h-[44px] gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.ageRestricted}
              onChange={(e) =>
                setForm({ ...form, ageRestricted: e.target.checked })
              }
            />
            Só maior de 18 anos
          </label>
        </div>
        <div className="md:col-span-2">
          <button type="submit" className="btn-primary py-3 w-full whitespace-nowrap" disabled={busy}>
            {busy ? "Criando..." : "Criar categoria"}
          </button>
        </div>
        <details className="md:col-span-12">
          <summary className="font-mono text-[0.75rem] uppercase tracking-widest text-muted-foreground cursor-pointer py-1 min-h-[44px] flex items-center">
            Endereço na loja (opcional)
          </summary>
          <div className="field mt-2 max-w-md">
            <label htmlFor="cat-slug">Endereço</label>
            <input
              id="cat-slug"
              className="input w-full"
              value={form.slug}
              onChange={(e) => setForm({ ...form, slug: e.target.value })}
              placeholder="gerado pelo nome se ficar vazio"
            />
            <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">É o final do endereço da página da categoria. Só mexa se já tiver link divulgado.</p>
          </div>
        </details>
      </form>

      <div className="field mb-6" style={{ maxWidth: 420 }}>
        <label htmlFor="cat-search">Buscar categoria</label>
        <input
          id="cat-search"
          className="input w-full"
          value={query}
          placeholder="Nome da categoria…"
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {items.length === 0 ? (
        <div className="admin-empty">
          <div className="admin-empty__num">0</div>
          <h2 className="admin-empty__title">Nenhuma categoria ainda</h2>
          <p className="admin-empty__text">Crie a primeira gaveta da loja no formulário acima.</p>
        </div>
      ) : visible.length === 0 ? (
        <div className="admin-empty">
          <h2 className="admin-empty__title">Nada com “{query}”</h2>
          <p className="admin-empty__text">Tente outra palavra ou limpe a busca.</p>
          <button type="button" className="btn-primary px-6 py-2" onClick={() => setQuery("")}>Limpar busca</button>
        </div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table admin-table--cards">
            <thead>
              <tr>
                <th>Categoria</th>
                <th>18+</th>
                <th>Situação</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((c) => {
                const editing = editingId === c.id;
                return (
                  <tr key={c.id}>
                    <td data-label="Categoria">
                      {c.depth === 0 && !query ? (
                        <span className="font-mono text-sm font-bold text-[#8bcf16] uppercase tracking-wide block pb-1" style={{ paddingLeft: 0 }}>
                          {c.name}
                        </span>
                      ) : null}
                      {editing ? (
                        <div className="grid gap-2" style={{ paddingLeft: `${c.depth * 16}px` }}>
                          <input className="input w-full" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} aria-label="Nome da categoria" />
                          <input className="input w-full" value={editForm.slug} onChange={(e) => setEditForm({ ...editForm, slug: e.target.value })} aria-label="Endereço" placeholder="endereço (slug)" />
                          <label className="font-mono text-[0.75rem] text-muted-foreground inline-flex items-center min-h-[44px] gap-2">
                            <input type="checkbox" checked={editForm.ageRestricted} onChange={(e) => setEditForm({ ...editForm, ageRestricted: e.target.checked })} />
                            Só maior de 18 anos
                          </label>
                          {impactLoading ? (
                            <p className="text-[0.75rem] text-muted-foreground" role="status" aria-live="polite">
                              Calculando impacto da mudança 18+...
                            </p>
                          ) : null}
                          {impactErr ? (
                            <p className="text-[0.75rem] text-destructive" role="alert">{impactErr}</p>
                          ) : null}
                          {impact && !impactLoading ? (
                            <div
                              className={`rounded-md border p-3 text-[0.75rem] ${impact.next ? "border-amber-500/40 bg-amber-500/10 text-amber-100" : "border-emerald-500/40 bg-emerald-500/10 text-emerald-100"}`}
                              role="status"
                              aria-live="polite"
                            >
                              <p className="font-bold mb-1">
                                {impact.next ? "Impacto: restringir para 18+" : "Impacto: remover restrição 18+"}
                              </p>
                              <p>{impact.message}</p>
                              <p className="mt-1 text-[0.72rem] opacity-90">
                                Total na categoria: {impact.totalProducts} · afetados por esta mudança: {impact.affectedCount} · já marcados no próprio produto: {impact.unaffectedOwnFlagCount}
                              </p>
                              {impact.sample.length > 0 ? (
                                <ul className="mt-2 list-disc pl-4 space-y-0.5">
                                  {impact.sample.map((p) => (
                                    <li key={p.id}><span className="font-medium">{p.name}</span> <span className="opacity-70">/{p.slug}</span></li>
                                  ))}
                                  {impact.affectedCount > impact.sample.length ? (
                                    <li className="opacity-80">+ {impact.affectedCount - impact.sample.length} outro(s)</li>
                                  ) : null}
                                </ul>
                              ) : null}
                              <p className="mt-2 opacity-80">A alteração só entra em vigor ao clicar em “Salvar”.</p>
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <>
                          <span className="font-mono text-sm font-bold text-white" style={{ paddingLeft: `${c.depth * 16}px` }}>
                            {c.depth > 0 ? "↳ " : ""}
                            {c.name}
                          </span>
                          <span className="font-mono text-[0.7rem] text-muted-foreground block" style={{ paddingLeft: `${c.depth * 16}px` }}>
                            /{c.slug}{c.depth === 0 ? " · departamento" : ""}
                          </span>
                        </>
                      )}
                    </td>
                    <td data-label="18+">
                      {c.ageRestricted ? <span className="admin-badge admin-badge--warn">Sim</span> : <span className="text-muted-foreground font-mono text-xs">—</span>}
                    </td>
                    <td data-label="Situação">
                      <span className={`admin-badge ${c.active ? "admin-badge--ok" : "admin-badge--err"}`}>
                        {c.active ? "Ativa" : "Desativada"}
                      </span>
                    </td>
                    <td data-label="Ações">
                      {editing ? (
                        <span className="flex flex-wrap gap-2 items-center">
                          <button type="button" className="btn-primary px-3 py-1 text-xs" onClick={() => void saveEdit(c.id)} disabled={busy}>Salvar</button>
                          <button type="button" className="font-mono text-xs underline text-muted-foreground" onClick={() => setEditingId(null)}>Cancelar</button>
                        </span>
                      ) : (
                        <span className="flex flex-wrap gap-2 items-center">
                          <button type="button" className="font-mono text-[0.75rem] uppercase font-bold py-1 px-2 border border-[#111] text-muted-foreground hover:border-[#8bcf16] hover:text-[#8bcf16]" onClick={() => startEdit(c)}>
                            Editar
                          </button>
                          <button
                            type="button"
                            className="font-mono text-[0.75rem] uppercase font-bold py-1 px-2 border border-[#111] text-muted-foreground hover:border-[#8bcf16] hover:text-[#8bcf16]"
                            onClick={() => void patch(c.id, { active: !c.active })}
                            disabled={busy}
                          >
                            {c.active ? "Desativar" : "Ativar"}
                          </button>
                          <button type="button" className="font-mono text-[0.75rem] text-destructive underline" onClick={() => remove(c)} disabled={busy}>
                            Excluir
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
