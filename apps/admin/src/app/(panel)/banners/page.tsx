"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { adminJson, messageOf } from "../../../lib/api";
import { useGateRedirect } from "../../../lib/useGate";
import { ImagePicker } from "../../components/ImagePicker";

type Banner = {
  id: string;
  title: string;
  subtitle?: string | null;
  eyebrow?: string | null;
  ctaLabel?: string | null;
  imageDesktop?: string | null;
  imageMobile?: string | null;
  imageUploadId?: string | null;
  imageMobileUploadId?: string | null;
  imageAlt?: string | null;
  link?: string | null;
  kind?: string;
  startsAt?: string | null;
  endsAt?: string | null;
  active?: boolean;
  position?: number;
  createdAt?: string;
};

export default function BannersPage() {
  const [items, setItems] = useState<Banner[]>([]);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<Partial<Banner>>({
    title: "", subtitle: "", eyebrow: "", ctaLabel: "",
    imageDesktop: "", imageMobile: "", imageUploadId: "", imageMobileUploadId: "", imageAlt: "",
    link: "", kind: "hero", active: true, position: 0,
  });
  useGateRedirect(failure);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const payload = await adminJson<{ items?: Banner[] }>("/api/admin/banners");
      setItems(payload.items ?? []);
      setFailure(null);
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao carregar banners."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const kindLabels = useMemo(() => ({
    hero: "Hero (destaque principal)",
    promo: "Promoção",
    institutional: "Institucional",
  }), []);

  async function create(e: React.FormEvent) {
    e.preventDefault(); if (busy) return;
    // Banner hero É a imagem: sem arte, o banner nem é criado.
    if ((form.kind ?? "hero") === "hero" && !form.imageUploadId && !form.imageDesktop) {
      setError("Envie a imagem do banner antes de criar. O banner hero aparece na loja como a imagem inteira, em tela cheia.");
      return;
    }
    if ((form.imageUploadId || form.imageDesktop) && !form.imageAlt?.trim()) {
      setError("Descreva a imagem no campo “Texto alternativo” — é ele que aparece se a imagem não carregar e que leitores de tela leem.");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      await adminJson("/api/admin/banners", {
        method: "POST",
        body: JSON.stringify({
          title: form.title?.trim(),
          subtitle: form.subtitle?.trim() || null,
          eyebrow: form.eyebrow?.trim() || null,
          ctaLabel: form.ctaLabel?.trim() || null,
          imageDesktop: form.imageDesktop?.trim() || null,
          imageMobile: form.imageMobile?.trim() || null,
          imageUploadId: form.imageUploadId?.trim() || null,
          imageMobileUploadId: form.imageMobileUploadId?.trim() || null,
          imageAlt: form.imageAlt?.trim() || null,
          link: form.link?.trim() || null,
          kind: form.kind ?? "hero",
          active: form.active ?? true,
          position: Number(form.position ?? 0),
        }),
      });
      setForm({ title: "", subtitle: "", eyebrow: "", ctaLabel: "",
        imageDesktop: "", imageMobile: "", imageUploadId: "", imageMobileUploadId: "", imageAlt: "", link: "", kind: "hero", active: true, position: 0 });
      setEditing(null);
      setNotice("Banner criado.");
      load();
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao criar banner."));
    } finally { setBusy(false); }
  }

  async function saveEdit(id: string) {
    if (busy) return;
    if ((form.imageUploadId || form.imageDesktop) && !form.imageAlt?.trim()) {
      setError("Descreva a imagem no campo “Texto alternativo” antes de salvar.");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      await adminJson(`/api/admin/banners/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          ...(form.title !== undefined ? { title: form.title?.trim() } : {}),
          ...(form.subtitle !== undefined ? { subtitle: form.subtitle?.trim() || null } : {}),
          ...(form.eyebrow !== undefined ? { eyebrow: form.eyebrow?.trim() || null } : {}),
          ...(form.ctaLabel !== undefined ? { ctaLabel: form.ctaLabel?.trim() || null } : {}),
          ...(form.imageDesktop !== undefined ? { imageDesktop: form.imageDesktop?.trim() || null } : {}),
          ...(form.imageMobile !== undefined ? { imageMobile: form.imageMobile?.trim() || null } : {}),
          ...(form.imageUploadId !== undefined ? { imageUploadId: form.imageUploadId?.trim() || null } : {}),
          ...(form.imageMobileUploadId !== undefined ? { imageMobileUploadId: form.imageMobileUploadId?.trim() || null } : {}),
          ...(form.imageAlt !== undefined ? { imageAlt: form.imageAlt?.trim() || null } : {}),
          ...(form.link !== undefined ? { link: form.link?.trim() || null } : {}),
          ...(form.kind !== undefined ? { kind: form.kind } : {}),
          ...(form.active !== undefined ? { active: form.active } : {}),
          ...(form.position !== undefined ? { position: Number(form.position ?? 0) } : {}),
        }),
      });
      setEditing(null);
      setNotice("Banner atualizado.");
      load();
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao atualizar banner."));
    } finally { setBusy(false); }
  }

  async function remove(b: Banner) {
    if (!confirm(`Remover o banner "${b.title}" da homepage?`)) return;
    if (busy) return; setBusy(true); setError(""); setNotice("");
    try {
      await adminJson(`/api/admin/banners/${b.id}`, { method: "DELETE" });
      setNotice("Banner removido."); load();
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao remover banner."));
    } finally { setBusy(false); }
  }

  if (loading) {
    return (
      <main className="px-6 pb-24">
        <p className="font-mono text-xs text-[#666]" role="status">Carregando banners…</p>
      </main>
    );
  }

  return (
    <main className="px-6 pb-24">
      <div className="admin-section-head">
        <div>
          <span className="admin-section-head__kicker">CMS</span>
          <h1 className="admin-section-head__title">Banners da página inicial</h1>
          <p className="admin-section-head__subtitle">Os banners aparecem um de cada vez, em tela cheia, no topo da loja. A imagem é a arte inteira (texto da campanha nela mesma) — envie a imagem larga e escolha para onde o clique leva o cliente.</p>
        </div>
      </div>

      {error ? (
        <p className="admin-notice admin-notice--err" role="alert">{error}</p>
      ) : null}
      {notice ? (
        <p className="admin-notice admin-notice--ok">{notice}</p>
      ) : null}

      <form onSubmit={create} className="admin-form grid grid-cols-1 md:grid-cols-12 gap-4 items-end mb-12">
        <div className="field md:col-span-5">
          <label htmlFor="bn-title">Nome do banner</label>
          <input id="bn-title" className="input w-full" required value={form.title ?? ""} placeholder="Ex.: Promoção de rifles" onChange={e => setForm({ ...form, title: e.target.value })} />
          <p className="font-mono text-[0.75rem] text-[#666] mt-1">Só para você achar o banner depois na lista.</p>
        </div>
        <div className="field md:col-span-3">
          <label htmlFor="bn-kind">Tipo</label>
          <select id="bn-kind" className="select w-full" value={form.kind ?? "hero"} onChange={e => setForm({ ...form, kind: e.target.value })}>
            {Object.entries(kindLabels).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>
        <div className="field md:col-span-2">
          <label htmlFor="bn-position">Posição</label>
          <input id="bn-position" className="input w-full" type="number" min={0} value={form.position ?? 0} onChange={e => setForm({ ...form, position: Number(e.target.value) })} />
          <p className="font-mono text-[0.75rem] text-[#666] mt-1">Ordem no carrossel: 0 aparece primeiro.</p>
        </div>
        <div className="md:col-span-2 flex items-center pb-3">
          <label className="text-sm text-[#a8ada8] flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={form.active ?? true} onChange={e => setForm({ ...form, active: e.target.checked })} />
            Ativo
          </label>
        </div>
        <div className="md:col-span-12 field">
          <label>Imagem do banner (obrigatória no banner principal)</label>
          <ImagePicker
            onUpload={(uploadId: string, _mime: string, _sizeBytes: number) => setForm({ ...form, imageUploadId: uploadId })}
            label="Carregar imagem do banner"
            currentUploadId={form.imageUploadId ?? null}
            onRemove={() => setForm({ ...form, imageUploadId: "" })}
          />
          <p className="font-mono text-[0.75rem] text-[#666] mt-1">Qualquer proporção: o palco da loja se ajusta ao formato da imagem e nada é cortado. Convertida para WebP · máx. 1 MB final. O texto da campanha vai dentro da imagem.</p>
        </div>
        <div className="field md:col-span-12">
          <label htmlFor="bn-alt">Texto alternativo da imagem (obrigatório)</label>
          <input id="bn-alt" className="input w-full" value={form.imageAlt ?? ""} placeholder="Ex.: Rifle de airsoft em promoção, com Frete Grátis" onChange={e => setForm({ ...form, imageAlt: e.target.value })} />
          <p className="font-mono text-[0.75rem] text-[#666] mt-1">Descreva a imagem em uma frase: aparece se ela não carregar e é o que leitores de tela leem para quem não enxerga.</p>
        </div>
        <details className="md:col-span-12 field">
          <summary className="font-mono text-[0.75rem] uppercase tracking-widest text-[#666] cursor-pointer py-1">
            Imagem para celular (opcional)
          </summary>
          <p className="font-mono text-[0.75rem] text-[#666] mt-2 mb-3">
            No celular a imagem principal pode ficar pequena e o texto sumir. Envie uma versão alta (4:5) com o texto legível; sem ela, a loja usa a imagem principal inteira, sem corte.
          </p>
          <ImagePicker
            ratio={4 / 5}
            hint="JPEG, PNG ou WebP · arte alta 4:5 · WebP 82%"
            onUpload={(uploadId: string) => setForm((f) => ({ ...f, imageMobileUploadId: uploadId }))}
            label="Carregar imagem do celular"
            currentUploadId={form.imageMobileUploadId ?? null}
            onRemove={() => setForm((f) => ({ ...f, imageMobileUploadId: "" }))}
          />
        </details>
        <div className="field md:col-span-6">
          <label htmlFor="bn-link">Ao clicar no banner, ir para (opcional)</label>
          <input id="bn-link" className="input w-full" value={form.link ?? ""} placeholder="/catalogo" onChange={e => setForm({ ...form, link: e.target.value })} />
          <p className="font-mono text-[0.75rem] text-[#666] mt-1">Ex.: /catalogo para abrir a lista de produtos.</p>
        </div>
        <div className="md:col-span-12 flex justify-end pr-28">
          <button type="submit" className="btn-primary px-8 py-3" disabled={busy}>{busy ? "Criando…" : "Criar banner"}</button>
        </div>
      </form>

      {items.length === 0 ? (
        <div className="admin-empty">
          <p className="text-[#666] font-mono text-xs">Nenhum banner cadastrado. Crie o primeiro para ativar o hero da loja.</p>
        </div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Imagem</th>
                <th>Título</th>
                <th>Tipo</th>
                <th>Posição</th>
                <th>Ativo</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {items.map((b) => {
                const isEditing = editing === b.id;
                return (
                  <tr key={b.id}>
                    <td className="p-3">
                      {isEditing ? (
                        <div style={{ minWidth: 220 }}>
                          <ImagePicker
                            onUpload={(uploadId: string) => setForm((f) => ({ ...f, imageUploadId: uploadId }))}
                            label="Trocar imagem"
                            currentUploadId={form.imageUploadId ?? null}
                            onRemove={() => setForm((f) => ({ ...f, imageUploadId: "" }))}
                          />
                          <p className="font-mono text-[0.75rem] text-[#666] mt-1">A nova imagem vale ao clicar em Salvar.</p>
                          <details className="mt-3">
                            <summary className="font-mono text-[0.7rem] uppercase tracking-widest text-[#666] cursor-pointer py-1">
                              Imagem para celular (opcional)
                            </summary>
                            <ImagePicker
                              ratio={4 / 5}
                              hint="JPEG, PNG ou WebP · arte alta 4:5 · WebP 82%"
                              onUpload={(uploadId: string) => setForm((f) => ({ ...f, imageMobileUploadId: uploadId }))}
                              label="Carregar imagem do celular"
                              currentUploadId={form.imageMobileUploadId ?? null}
                              onRemove={() => setForm((f) => ({ ...f, imageMobileUploadId: "" }))}
                            />
                          </details>
                        </div>
                      ) : b.imageUploadId ? (
                        <img src={`/api/banners/image/${b.imageUploadId}`} alt={b.title} className="w-28 h-14 object-cover border border-[#111]" />
                      ) : b.imageDesktop ? (
                        <img src={b.imageDesktop} alt={b.title} className="w-28 h-14 object-cover border border-[#111]" />
                      ) : (
                        <span className="w-28 h-14 flex items-center justify-center border border-[#111] text-[#666] font-mono text-xs">sem imagem</span>
                      )}
                    </td>
                    <td className="p-3">
                      {isEditing ? (
                        <>
                          <input className="input" value={form.title ?? b.title} onChange={e => setForm({ ...form, title: e.target.value })} />
                          <label className="font-mono text-[0.7rem] uppercase tracking-widest text-[#666] block mt-3 mb-1" htmlFor={`bn-alt-${b.id}`}>
                            Texto alternativo (obrigatório)
                          </label>
                          <input
                            id={`bn-alt-${b.id}`}
                            className="input"
                            value={form.imageAlt ?? ""}
                            placeholder="Descreva a imagem do banner"
                            onChange={e => setForm({ ...form, imageAlt: e.target.value })}
                          />
                        </>
                      ) : (
                        <>
                          <div className="font-mono text-sm font-bold text-white">{b.title}</div>
                          {b.subtitle ? <span className="font-mono text-[0.75rem] uppercase tracking-widest text-[#666] mt-1 block">{b.subtitle}</span> : null}
                        </>
                      )}
                    </td>
                    <td className="p-3 font-mono text-xs text-[#666]">
                      {kindLabels[(b.kind as keyof typeof kindLabels) ?? "hero"] ?? b.kind}
                    </td>
                    <td className="p-3 font-mono text-sm text-[#666]">{b.position ?? 0}</td>
                    <td className="p-3">
                      {isEditing ? (
                        <label className="font-mono text-xs"><input type="checkbox" checked={form.active ?? true} onChange={e => setForm({ ...form, active: e.target.checked })} /> ativo</label>
                      ) : (
                        <span className={`admin-badge ${b.active ? "admin-badge--ok" : "admin-badge--err"}`}>
                          {b.active ? "Sim" : "Não"}
                        </span>
                      )}
                    </td>
                    <td className="p-3 flex flex-wrap gap-2 items-center">
                      {isEditing ? (
                        <>
                          <button type="button" className="btn-primary px-3 py-1 text-xs" onClick={() => saveEdit(b.id)} disabled={busy}>Salvar</button>
                          <button type="button" className="font-mono text-xs underline text-[#666]" onClick={() => setEditing(null)}>Cancelar</button>
                        </>
                      ) : (
                        <>
                          <button type="button" className="font-mono text-[0.75rem] uppercase font-bold py-1 px-3 border border-[#111] text-[#666]" onClick={() => { setEditing(b.id); setForm({ ...b, active: !!b.active, imageUploadId: b.imageUploadId ?? "", imageMobileUploadId: b.imageMobileUploadId ?? "", imageAlt: b.imageAlt ?? "" }); }}>Editar</button>
                          <button type="button" className="font-mono text-[0.75rem] uppercase font-bold py-1 px-3 border border-[#dc2626]/40 text-[#dc2626]" onClick={() => remove(b)} disabled={busy}>Excluir</button>
                        </>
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
