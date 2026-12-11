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
  fit?: string;
  focalX?: number | null;
  focalY?: number | null;
  imageWidth?: number | null;
  imageHeight?: number | null;
  createdAt?: string;
};

export default function BannersPage() {
  const [items, setItems] = useState<Banner[]>([]);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [displayReady, setDisplayReady] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<Partial<Banner>>({
    title: "", subtitle: "", eyebrow: "", ctaLabel: "",
    imageDesktop: "", imageMobile: "", imageUploadId: "", imageMobileUploadId: "", imageAlt: "",
    link: "", kind: "hero", active: true, position: 0,
    fit: "contain", focalX: 50, focalY: 50, imageWidth: null, imageHeight: null,
  });
  useGateRedirect(failure);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const payload = await adminJson<{ items?: Banner[]; displayReady?: boolean }>("/api/admin/banners");
      setItems(payload.items ?? []);
      setDisplayReady(payload.displayReady ?? null);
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

  // Banner novo sem posição explícita entra no fim da fila (maior posição + 1),
  // nunca repete o 0 de um banner existente.
  const nextBannerPosition = items.reduce((max, b) => Math.max(max, (b.position ?? 0) + 1), 0);

  const previewSrc = form.imageUploadId ? `/api/banners/image/${form.imageUploadId}` : form.imageDesktop?.trim() || "";
  const bannerRatio = form.imageWidth && form.imageHeight ? form.imageWidth / form.imageHeight : null;
  const bannerSizeWarning: string | null = (() => {
    if (!bannerRatio || !form.imageWidth) return null;
    const parts: string[] = [];
    if (form.imageWidth < 1600) {
      parts.push(`Resolução baixa (${form.imageWidth}px de largura) — pode ficar borrada em tela grande; o ideal é 1920px.`);
    }
    if (bannerRatio < 2.2) {
      parts.push(
        `Proporção ${bannerRatio.toFixed(2)}:1 — o ideal é 8:3 (1920×720). ${
          form.fit === "cover"
            ? "No modo Preencher, as bordas podem ser cortadas pelo foco."
            : "Esta arte será exibida inteira, com fundo desfocado nas laterais."
        }`,
      );
    }
    return parts.length ? parts.join(" ") : null;
  })();

  const setFocalFromEvent = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 100);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 100);
    setForm((f) => ({ ...f, focalX: Math.max(0, Math.min(100, x)), focalY: Math.max(0, Math.min(100, y)) }));
  };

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
          position: form.position && form.position > 0 ? Number(form.position) : nextBannerPosition,
          fit: form.fit === "cover" ? "cover" : "contain",
          focalX: form.focalX ?? 50,
          focalY: form.focalY ?? 50,
          imageWidth: form.imageWidth ?? null,
          imageHeight: form.imageHeight ?? null,
        }),
      });
      setForm({ title: "", subtitle: "", eyebrow: "", ctaLabel: "",
        imageDesktop: "", imageMobile: "", imageUploadId: "", imageMobileUploadId: "", imageAlt: "", link: "", kind: "hero", active: true, fit: "contain", focalX: 50, focalY: 50, imageWidth: null, imageHeight: null, position: (form.position && form.position > 0 ? Number(form.position) : nextBannerPosition) + 1 });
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
          ...(form.fit !== undefined ? { fit: form.fit } : {}),
          ...(form.focalX !== undefined ? { focalX: form.focalX } : {}),
          ...(form.focalY !== undefined ? { focalY: form.focalY } : {}),
          ...(form.imageWidth !== undefined ? { imageWidth: form.imageWidth } : {}),
          ...(form.imageHeight !== undefined ? { imageHeight: form.imageHeight } : {}),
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
    if (!confirm(`Remover o banner "${b.title}" da homepage? Essa ação retira o banner da loja imediatamente.`)) return;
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
        <p className="font-mono text-xs text-muted-foreground" role="status">Carregando banners…</p>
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

      <div aria-live="polite" aria-atomic="true">
        {error ? (
          <p className="admin-notice admin-notice--err" role="alert">{error}</p>
        ) : null}
        {notice ? (
          <p className="admin-notice admin-notice--ok" role="status">{notice}</p>
        ) : null}
      </div>

      {displayReady === false ? (
        <p className="admin-notice admin-notice--warn" role="alert">
          Modo de exibição, foco e tamanho ainda não gravam em produção: falta aplicar a migration 038 (bootstrap autorizado). Até lá, todo banner é exibido inteiro com foco central — a escolha abaixo passa a valer quando a migration entrar.
        </p>
      ) : null}

      <form onSubmit={create} className="admin-form grid grid-cols-1 md:grid-cols-12 gap-4 items-end mb-12">
        <div className="field md:col-span-5">
          <label htmlFor="bn-title">Nome do banner</label>
          <input id="bn-title" className="input w-full" required value={form.title ?? ""} placeholder="Ex.: Promoção de rifles" onChange={e => setForm({ ...form, title: e.target.value })} />
          <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Só para você achar o banner depois na lista.</p>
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
          <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Ordem no carrossel: 0 aparece primeiro.</p>
        </div>
        <div className="md:col-span-2 flex items-center pb-3">
          <label className="text-sm text-[#a8ada8] flex items-center gap-3 cursor-pointer min-h-[44px]" htmlFor="bn-active">
            <input id="bn-active" type="checkbox" className="h-4 w-4" checked={form.active ?? true} onChange={e => setForm({ ...form, active: e.target.checked })} />
            Ativo
          </label>
        </div>
        <div className="md:col-span-12 field">
          <p className="block text-[0.88rem] font-bold text-[#a8ada8] mb-2">Imagem do banner (obrigatória no banner principal)</p>
          <ImagePicker
            onUpload={(uploadId: string, _mime: string, _sizeBytes: number, dims?: { width: number; height: number }) =>
              setForm((f) => ({ ...f, imageUploadId: uploadId, ...(dims ? { imageWidth: dims.width, imageHeight: dims.height } : {}) }))
            }
            label="Carregar imagem do banner"
            currentUploadId={form.imageUploadId ?? null}
            onRemove={() => setForm({ ...form, imageUploadId: "" })}
          />
          <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Ideal: 1920×720 (8:3), texto e logo nos 1200px centrais. Outra proporção entra inteira com fundo desfocado, sem corte. Convertida para WebP · máx. 1 MB final.</p>
          {bannerSizeWarning ? (
            <p className="font-mono text-[0.75rem] text-[#fbbf24] mt-1" role="alert">{bannerSizeWarning}</p>
          ) : null}
        </div>
        <div className="field md:col-span-12">
          <label htmlFor="bn-alt">Texto alternativo da imagem (obrigatório)</label>
          <input id="bn-alt" className="input w-full" value={form.imageAlt ?? ""} placeholder="Ex.: Rifle de airsoft em promoção, com Frete Grátis" onChange={e => setForm({ ...form, imageAlt: e.target.value })} />
          <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Descreva a imagem em uma frase: aparece se ela não carregar e é o que leitores de tela leem para quem não enxerga.</p>
        </div>
        <details className="md:col-span-12 field">
          <summary className="font-mono text-[0.75rem] uppercase tracking-widest text-muted-foreground cursor-pointer py-2 min-h-[44px] inline-flex items-center">
            Imagem para celular (opcional)
          </summary>
          <p className="font-mono text-[0.75rem] text-muted-foreground mt-2 mb-3">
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
          {!form.imageMobileUploadId ? (
            <p className="font-mono text-[0.75rem] text-[#fbbf24] mt-2" role="alert">
              Sem arte de celular: a arte do desktop será exibida inteira, em tamanho reduzido. Envie uma arte 1080×1350 para ficar como as grandes lojas.
            </p>
          ) : null}
        </details>
        <div className="field md:col-span-12">
          <fieldset>
            <legend className="font-mono text-[0.75rem] uppercase tracking-widest text-muted-foreground mb-2">Como a imagem preenche o palco</legend>
            <div className="flex flex-wrap gap-4">
              <label className="text-sm text-[#a8ada8] flex items-center gap-3 cursor-pointer min-h-[44px]">
                <input type="radio" name="bn-fit" className="h-4 w-4" checked={(form.fit ?? "contain") === "contain"} onChange={() => setForm({ ...form, fit: "contain" })} />
                Mostrar inteira (recomendado para artes com texto)
              </label>
              <label className="text-sm text-[#a8ada8] flex items-center gap-3 cursor-pointer min-h-[44px]">
                <input type="radio" name="bn-fit" className="h-4 w-4" checked={form.fit === "cover"} onChange={() => setForm({ ...form, fit: "cover" })} />
                Preencher (pode cortar as bordas)
              </label>
            </div>
            <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Inteira nunca corta. Preencher pode cortar texto da arte — marque o foco no ponto que não pode sumir.</p>
          </fieldset>
        </div>
        {previewSrc ? (
          <div className="md:col-span-12">
            <span className="font-mono text-[0.75rem] uppercase tracking-widest text-muted-foreground">Prévia</span>
            <div className="flex flex-wrap gap-4 items-start mt-2">
              <div className="flex-1 min-w-[260px]">
                <div
                  className="relative w-full aspect-[8/3] bg-black border border-[#111] overflow-hidden"
                  style={{ cursor: form.fit === "cover" ? "crosshair" : undefined }}
                  onClick={form.fit === "cover" ? setFocalFromEvent : undefined}
                  onKeyDown={form.fit === "cover" ? (e) => {
                    const step = e.shiftKey ? 10 : 1;
                    let dx = 0;
                    let dy = 0;
                    if (e.key === "ArrowLeft") dx = -step;
                    else if (e.key === "ArrowRight") dx = step;
                    else if (e.key === "ArrowUp") dy = -step;
                    else if (e.key === "ArrowDown") dy = step;
                    else return;
                    e.preventDefault();
                    setForm((f) => ({
                      ...f,
                      focalX: Math.max(0, Math.min(100, (f.focalX ?? 50) + dx)),
                      focalY: Math.max(0, Math.min(100, (f.focalY ?? 50) + dy)),
                    }));
                  } : undefined}
                  role={form.fit === "cover" ? "group" : undefined}
                  tabIndex={form.fit === "cover" ? 0 : undefined}
                  aria-label={form.fit === "cover" ? `Ponto focal do banner no desktop. Posição atual: ${form.focalX ?? 50}% horizontal, ${form.focalY ?? 50}% vertical. Clique na imagem ou use as setas do teclado para ajustar.` : undefined}
                  title={form.fit === "cover" ? "Clique para marcar o ponto focal" : undefined}
                >
                  {(form.fit ?? "contain") === "contain" ? (
                    <div
                      aria-hidden="true"
                      className="absolute inset-0"
                      style={{ backgroundImage: `url("${previewSrc}")`, backgroundSize: "cover", backgroundPosition: "center", filter: "blur(24px) brightness(0.55)", transform: "scale(1.15)" }}
                    />
                  ) : null}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={previewSrc}
                    alt={form.imageAlt?.trim() ? `Prévia do banner no desktop: ${form.imageAlt.trim()}` : "Prévia do banner no desktop (sem texto alternativo definido)"}
                    className="absolute inset-0 w-full h-full"
                    style={{
                      objectFit: form.fit === "cover" ? "cover" : "contain",
                      objectPosition: form.fit === "cover" ? `${form.focalX ?? 50}% ${form.focalY ?? 50}%` : undefined,
                    }}
                  />
                  {form.fit === "cover" ? (
                    <span
                      aria-hidden="true"
                      className="absolute w-3 h-3 -ml-1.5 -mt-1.5 rounded-full border-2 border-white pointer-events-none"
                      style={{ left: `${form.focalX ?? 50}%`, top: `${form.focalY ?? 50}%` }}
                    />
                  ) : null}
                </div>
                <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">
                  Desktop{form.fit === "cover" ? " — clique na imagem para marcar o ponto que nunca pode sumir no corte" : ""}
                </p>
              </div>
              <div className="w-[140px] shrink-0">
                <div className="relative w-full aspect-[4/5] bg-black border border-[#111] overflow-hidden">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={form.imageMobileUploadId ? `/api/banners/image/${form.imageMobileUploadId}` : previewSrc}
                    alt={form.imageAlt?.trim() ? `Prévia do banner no celular: ${form.imageAlt.trim()}` : "Prévia do banner no celular (sem texto alternativo definido)"}
                    className={`absolute inset-0 w-full h-full ${form.fit === "cover" ? "object-cover" : "object-contain"}`}
                    style={form.fit === "cover" ? { objectPosition: form.imageMobileUploadId ? "50% 50%" : "68% 50%" } : undefined}
                  />
                </div>
                <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Celular</p>
              </div>
            </div>
          </div>
        ) : null}
        <div className="field md:col-span-6">
          <label htmlFor="bn-cta">Texto do botão sobre a imagem (opcional)</label>
          <input id="bn-cta" className="input w-full" value={form.ctaLabel ?? ""} placeholder="Ex.: Ver ofertas" onChange={e => setForm({ ...form, ctaLabel: e.target.value })} />
          <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Só aparece na loja se preenchido — sem ele, nenhum botão sobre a arte. O nome do banner nunca aparece para o cliente.</p>
        </div>
        <div className="field md:col-span-6">
          <label htmlFor="bn-link">Ao clicar no banner, ir para (opcional)</label>
          <input id="bn-link" className="input w-full" value={form.link ?? ""} placeholder="/catalogo" onChange={e => setForm({ ...form, link: e.target.value })} />
          <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Ex.: /catalogo para abrir a lista de produtos.</p>
        </div>
        <div className="md:col-span-12 flex justify-end pr-28">
          <button type="submit" className="btn-primary px-8 py-3" disabled={busy}>{busy ? "Criando…" : "Criar banner"}</button>
        </div>
      </form>

      {items.length === 0 ? (
        <div className="admin-empty">
          <p className="text-muted-foreground font-mono text-xs">Nenhum banner cadastrado. Crie o primeiro para ativar o hero da loja.</p>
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
                            onUpload={(uploadId: string, _mime: string, _sizeBytes: number, dims?: { width: number; height: number }) =>
                              setForm((f) => ({ ...f, imageUploadId: uploadId, ...(dims ? { imageWidth: dims.width, imageHeight: dims.height } : {}) }))
                            }
                            label="Trocar imagem"
                            currentUploadId={form.imageUploadId ?? null}
                            onRemove={() => setForm((f) => ({ ...f, imageUploadId: "" }))}
                          />
                          <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">A nova imagem vale ao clicar em Salvar.</p>
                          <details className="mt-3">
                            <summary className="font-mono text-[0.7rem] uppercase tracking-widest text-muted-foreground cursor-pointer py-2 min-h-[44px] inline-flex items-center">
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
                        <img src={`/api/banners/image/${b.imageUploadId}`} alt={b.imageAlt || b.title} className="w-28 h-14 object-cover border border-[#111]" />
                      ) : b.imageDesktop ? (
                        <img src={b.imageDesktop} alt={b.imageAlt || b.title} className="w-28 h-14 object-cover border border-[#111]" />
                      ) : (
                        <span className="w-28 h-14 flex items-center justify-center border border-[#111] text-muted-foreground font-mono text-xs">sem imagem</span>
                      )}
                    </td>
                    <td className="p-3">
                      {isEditing ? (
                        <>
                          <label className="font-mono text-[0.7rem] uppercase tracking-widest text-muted-foreground block mb-1" htmlFor={`bn-title-${b.id}`}>
                            Nome do banner
                          </label>
                          <input id={`bn-title-${b.id}`} className="input" value={form.title ?? b.title} onChange={e => setForm({ ...form, title: e.target.value })} />
                          <label className="font-mono text-[0.7rem] uppercase tracking-widest text-muted-foreground block mt-3 mb-1" htmlFor={`bn-alt-${b.id}`}>
                            Texto alternativo da imagem (obrigatório)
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
                          {b.subtitle ? <span className="font-mono text-[0.75rem] uppercase tracking-widest text-muted-foreground mt-1 block">{b.subtitle}</span> : null}
                        </>
                      )}
                    </td>
                    <td className="p-3 font-mono text-xs text-muted-foreground">
                      {kindLabels[(b.kind as keyof typeof kindLabels) ?? "hero"] ?? b.kind}
                    </td>
                    <td className="p-3 font-mono text-sm text-muted-foreground">{b.position ?? 0}</td>
                    <td className="p-3">
                      {isEditing ? (
                        <label className="font-mono text-xs flex items-center gap-2 min-h-[44px] cursor-pointer" htmlFor={`bn-active-${b.id}`}>
                          <input id={`bn-active-${b.id}`} type="checkbox" className="h-4 w-4" checked={form.active ?? true} onChange={e => setForm({ ...form, active: e.target.checked })} />
                          Ativo
                        </label>
                      ) : (
                        <span className={`admin-badge ${b.active ? "admin-badge--ok" : "admin-badge--err"}`}>
                          {b.active ? "Sim" : "Não"}
                        </span>
                      )}
                    </td>
                    <td className="p-3 flex flex-wrap gap-2 items-center">
                      {isEditing ? (
                        <>
                          <button type="button" className="btn-primary px-4 py-2 text-xs min-h-[44px]" onClick={() => saveEdit(b.id)} disabled={busy}>Salvar</button>
                          <button type="button" className="font-mono text-xs underline text-muted-foreground min-h-[44px] px-2 inline-flex items-center" onClick={() => setEditing(null)}>Cancelar</button>
                        </>
                      ) : (
                        <>
                          <button type="button" className="font-mono text-[0.75rem] uppercase font-bold py-2 px-3 min-h-[44px] inline-flex items-center border border-[#111] text-muted-foreground" aria-label={`Editar banner ${b.title}`} onClick={() => { setEditing(b.id); setForm({ ...b, active: !!b.active, imageUploadId: b.imageUploadId ?? "", imageMobileUploadId: b.imageMobileUploadId ?? "", imageAlt: b.imageAlt ?? "" }); }}>Editar</button>
                          <button type="button" className="font-mono text-[0.75rem] uppercase font-bold py-2 px-3 min-h-[44px] inline-flex items-center border border-[#dc2626]/40 text-destructive" aria-label={`Excluir banner ${b.title}`} onClick={() => remove(b)} disabled={busy}>Excluir</button>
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
