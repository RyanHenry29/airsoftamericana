"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { API_URL, adminFetch } from "../../../../lib/api";
import { ImagePicker } from "../../../components/ImagePicker";

type Category = { id: string; name: string; slug: string; ageRestricted?: boolean };
type Brand = { id: string; name: string; slug: string };

export default function NewProductPage() {
  const router = useRouter();
  const [cats, setCats] = useState<Category[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [busy, setBusy] = useState(false);
  const [metaState, setMetaState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [fotoUploadId, setFotoUploadId] = useState("");
  const [fotoBusy, setFotoBusy] = useState(false);
  const [fotoUrl, setFotoUrl] = useState("");
  const [meRole, setMeRole] = useState<string|null>(null);
  const [data, setData] = useState({
    name: "",
    slug: "",
    sku: "",
    categoryId: "",
    brandId: "",
    price: "",
    promo: "",
    stock: "10",
    min: "3",
    published: true,
    featured: false,
    ageRestricted: false,
    description: "",
    condicao: "novo",
    estadoConservacao: "",
    acessoriosIncluidos: "",
    garantiaDias: "30",
    tags: "",
    seoTitle: "",
    seoDescription: "",
    costCents: "",
  });
  const canCost = meRole!=null && ["superadmin","gerente","financeiro"].includes(meRole);

  useEffect(() => {
    async function load() {
      fetch(`${API_URL}/api/admin/me`, { credentials: "include" }).then(r=>r.json()).then(j=>setMeRole(j?.user?.role??null)).catch(()=>{});
      try {
        const [c, b] = await Promise.all([
          fetch(`${API_URL}/api/store/categories`, { credentials: "include" }).then((r) => r.json().catch(() => null)),
          fetch(`${API_URL}/api/store/brands`, { credentials: "include" }).then((r) => r.json().catch(() => null)),
        ]);
        if (!Array.isArray(c) || !Array.isArray(b)) throw new Error("meta");
        setCats(c);
        setBrands(b);
        if (c[0]) setData((d) => ({ ...d, categoryId: c[0].id, ageRestricted: !!c[0].ageRestricted }));
        setMetaState("ready");
      } catch {
        setMetaState("error");
        setError("Não foi possível carregar categorias e marcas. Recarregue a página — sem elas o cadastro não é enviado.");
      }
    }
    load();
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (metaState !== "ready") return;
    setError("");
    if ((data.condicao==="usado"||data.condicao==="seminovo") && !data.estadoConservacao.trim()) { setError("Produtos usados/seminovos exigem estado de conservação."); return; }
    setBusy(true);
    try {
      const res = await adminFetch("/api/admin/products", {
        method: "POST",
        body: JSON.stringify({
          name: data.name.trim(),
          slug: data.slug.trim() || data.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          description: data.description.trim(),
          categoryId: data.categoryId,
          brandId: data.brandId || undefined,
          ageRestricted: data.ageRestricted,
          featured: data.featured,
          published: data.published,
          condicao: data.condicao,
          estadoConservacao: data.estadoConservacao,
          acessoriosIncluidos: data.acessoriosIncluidos,
          garantiaDias: Number(data.garantiaDias)||0,
          tags: data.tags,
          seoTitle: data.seoTitle,
          seoDescription: data.seoDescription,
          ...(canCost && data.costCents!=="" ? { costCents: Math.round(Number(data.costCents) * 100) } : {}),
          variants: [
            {
              sku: data.sku.trim(),
              name: data.name.trim(),
              priceCents: Math.round(Number(data.price) * 100),
              promoPriceCents: data.promo ? Math.round(Number(data.promo) * 100) : null,
              stockPhysical: Number(data.stock) || 0,
              stockMin: Number(data.min) || 0,
              weightGrams: 500,
              active: true,
            },
          ],
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: { message?: string }; product?: { id?: string }; id?: string };
      if (!res.ok) {
        setError(json.error?.message ?? "Falha ao cadastrar produto.");
        return;
      }
      const productId = json.product?.id ?? json.id;
      const imageUrl = fotoUploadId ? (fotoUploadId.startsWith("http") ? fotoUploadId : `/api/banners/image/${fotoUploadId}`) : fotoUrl.trim();
      if (productId && imageUrl) {
        const imgRes = await adminFetch(`/api/admin/products/${productId}/images`, {
          method: "POST",
          body: JSON.stringify({ url: imageUrl, alt: data.name.trim() }),
        });
        if (!imgRes.ok) {
          setError("Produto criado, mas a foto não foi anexada. Abra o produto na lista para adicionar a foto — não crie de novo.");
          return;
        }
      }
      router.push("/products");
      router.refresh();
    } catch {
      setError("Erro de conexão com a API.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="px-6 pb-24">
      <header className="mb-12 border-b border-[#111] pb-6">
        <h1 className="font-display font-black text-3xl md:text-4xl uppercase leading-none tracking-tighter text-white">
          Novo produto
        </h1>
        <p className="font-mono text-[0.75rem] uppercase tracking-widest text-muted-foreground mt-2">
          Variação única com SKU + estoque inicial
        </p>
        <div className="mt-4">
          <Link href="/assistente" className="btn-outline px-6 py-3">
            Preencher com IA
          </Link>
          <p className="font-mono text-[0.75rem] text-muted-foreground mt-2">
            Tem a foto e as informações do produto? O assistente monta o rascunho para você conferir aqui antes de salvar.
          </p>
        </div>
      </header>

      <form onSubmit={onSubmit} className="border border-[#111] bg-[#0a0a0a] p-8 w-full max-w-4xl grid grid-cols-1 gap-6" noValidate>
        <h2 className="font-display font-black text-xl text-white uppercase">1 · O produto</h2>
        <div className="field">
          <label htmlFor="name">Nome</label>
          <input id="name" className="input" required value={data.name} onChange={(e) => setData({ ...data, name: e.target.value })} placeholder="Ex.: Rifle de airsoft XTR 4.5" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="field">
            <label htmlFor="categoryId">Categoria</label>
            <select id="categoryId" className="select" value={data.categoryId} onChange={(e) => { const cat = cats.find((c) => c.id === e.target.value); setData({ ...data, categoryId: e.target.value, ...(cat ? { ageRestricted: !!cat.ageRestricted } : {}) }); }}>
              {cats.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="brandId">Marca</label>
            <select id="brandId" className="select" value={data.brandId} onChange={(e) => setData({ ...data, brandId: e.target.value })}>
              <option value="">Sem marca</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="field">
            <label htmlFor="sku">Código do produto (SKU)</label>
            <input id="sku" className="input" required value={data.sku} onChange={(e) => setData({ ...data, sku: e.target.value })} placeholder="Ex.: LEG-1234" />
            <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Código único da etiqueta e do estoque. Não pode repetir.</p>
          </div>
          <div className="field">
            <label htmlFor="condicao">Condição</label>
            <select id="condicao" className="select" value={data.condicao} onChange={e=>setData({...data,condicao:e.target.value})}><option value="novo">Novo</option><option value="usado">Usado</option><option value="seminovo">Seminovo</option></select>
            {data.condicao !== "novo" ? (
              <>
                <label htmlFor="conserv" className="mt-3 block">Estado de conservação <span className="text-destructive">*</span></label>
                <input id="conserv" className="input" value={data.estadoConservacao} onChange={e=>setData({...data,estadoConservacao:e.target.value})} placeholder="Ex.: usado 3 meses, perfeito" />
              </>
            ) : null}
          </div>
        </div>
        <div className="field">
          <label htmlFor="description">Descrição</label>
          <textarea id="description" className="input" rows={4} value={data.description} onChange={(e) => setData({ ...data, description: e.target.value })} placeholder="O que é o produto, o que vem na caixa, para quem serve…" />
        </div>
        <label className="flex items-center gap-3 text-sm font-bold">
          <input type="checkbox" checked={data.ageRestricted} onChange={(e) => setData({ ...data, ageRestricted: e.target.checked })} className="accent-[#8bcf16]" /> Só maior de 18 anos
          <span className="font-mono text-[0.75rem] text-muted-foreground font-normal">réplicas e itens com restrição de idade</span>
        </label>

        <h2 className="font-display font-black text-xl text-white uppercase mt-2">2 · Preço e estoque</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="field">
            <label htmlFor="price">Preço de venda (R$)</label>
            <input id="price" className="input" inputMode="decimal" required value={data.price} onChange={(e) => setData({ ...data, price: e.target.value })} placeholder="299.90" />
            <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Preço que o cliente paga na loja.</p>
          </div>
          <div className="field">
            <label htmlFor="promo">Preço promocional (R$, opcional)</label>
            <input id="promo" className="input" inputMode="decimal" value={data.promo} onChange={(e) => setData({ ...data, promo: e.target.value })} placeholder="279.90" />
            <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Se preencher, aparece como preço riscado na loja.</p>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="field">
            <label htmlFor="stock">Estoque inicial</label>
            <input id="stock" className="input" inputMode="numeric" value={data.stock} onChange={(e) => setData({ ...data, stock: e.target.value })} />
            <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Quantos você tem para vender agora.</p>
          </div>
          <div className="field">
            <label htmlFor="min">Estoque mínimo</label>
            <input id="min" className="input" inputMode="numeric" value={data.min} onChange={(e) => setData({ ...data, min: e.target.value })} />
            <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Abaixo disso, o produto aparece em “Estoque baixo” no início.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-6 text-sm font-bold">
          <label className="flex items-center gap-3">
            <input type="checkbox" checked={data.published} onChange={(e) => setData({ ...data, published: e.target.checked })} className="accent-[#8bcf16]" /> Publicar na loja agora
          </label>
          <label className="flex items-center gap-3">
            <input type="checkbox" checked={data.featured} onChange={(e) => setData({ ...data, featured: e.target.checked })} className="accent-[#8bcf16]" /> Destacar na página inicial
          </label>
        </div>
        <p className="font-mono text-[0.75rem] text-muted-foreground -mt-3">
          Sem publicar, o produto fica em rascunho (só aparece no painel). Destacar coloca na vitrine da página inicial.
        </p>

        <h2 className="font-display font-black text-xl text-white uppercase mt-2">3 · Foto do produto</h2>
        <div className="field">
          <label>Foto principal</label>
          <ImagePicker
            ratio={1}
            uploadPath="/api/admin/products/images/upload"
            storagePath="/api/admin/products/images/storage-upload"
            hint="JPEG, PNG ou WebP · foto quadrada · WebP 82%"
            label="Enviar foto do produto"
            currentUploadId={fotoUploadId || null}
            onUpload={(uploadId: string) => { setFotoUploadId(uploadId); setFotoUrl(""); }}
            onBusyChange={setFotoBusy}
            onRemove={() => setFotoUploadId("")}
          />
          <p className="font-mono text-[0.75rem] text-muted-foreground mt-1">A foto entra junto quando você clicar em Cadastrar produto. Depois dá para trocar na página do produto.</p>
        </div>
        <details>
          <summary className="font-mono text-[0.75rem] uppercase tracking-widest text-muted-foreground cursor-pointer py-1">
            Ou colar o endereço de uma foto já hospedada
          </summary>
          <div className="field mt-2">
            <label htmlFor="foto-url">Endereço da foto (URL)</label>
            <input id="foto-url" className="input" value={fotoUrl} onChange={(e) => { setFotoUrl(e.target.value); if (e.target.value.trim()) setFotoUploadId(""); }} placeholder="https://…" />
          </div>
        </details>
        <details>
          <summary className="font-mono text-[0.75rem] uppercase tracking-widest text-muted-foreground cursor-pointer py-1">
            Mais detalhes (opcional)
          </summary>
          <div className="grid grid-cols-1 gap-6 mt-4">
            <div className="field">
              <label htmlFor="slug">Endereço na loja</label>
              <input id="slug" className="input" value={data.slug} onChange={(e) => setData({ ...data, slug: e.target.value })} placeholder="gerado pelo nome se ficar vazio" />
            </div>
            <div className="field"><label htmlFor="garantia">Garantia (dias)</label><input id="garantia" className="input" type="number" min={0} value={data.garantiaDias} onChange={e=>setData({...data,garantiaDias:e.target.value})} /></div>
        <div className="field"><label htmlFor="acess">Acessórios incluídos</label><input id="acess" className="input" value={data.acessoriosIncluidos} onChange={e=>setData({...data,acessoriosIncluidos:e.target.value})} /></div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="field"><label htmlFor="tags">Tags (v?rgula)</label><input id="tags" className="input" value={data.tags} onChange={e=>setData({...data,tags:e.target.value})} /></div>
          {canCost ? <div className="field"><label htmlFor="cost">Custo interno (centavos)* </label><input id="cost" className="input" type="number" min={0} value={data.costCents ?? ""} onChange={e=>setData({...data,costCents:e.target.value})} /><p className="font-mono text-[0.75rem] text-muted-foreground mt-1">Apenas para papéis autorizados (superadmin, gerente, financeiro); nunca público.</p></div> : <p className="font-mono text-[0.75rem] text-muted-foreground self-end">Custo interno oculto (papel sem permissão).</p>}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="field"><label htmlFor="seot">Título para o Google</label><input id="seot" className="input" value={data.seoTitle} onChange={e=>setData({...data,seoTitle:e.target.value})} /></div>
          <div className="field"><label htmlFor="seod">Resumo para o Google</label><input id="seod" className="input" value={data.seoDescription} onChange={e=>setData({...data,seoDescription:e.target.value})} /></div>
        </div>
          </div>
        </details>
        {error && (
          <p role="alert" className="text-destructive font-mono text-xs font-bold mb-4">{error}</p>
        )}
        <div className="flex gap-4">
          <button type="submit" className="btn-primary px-8 py-3" disabled={busy || fotoBusy || metaState !== "ready"}>
            {busy ? "Cadastrando..." : metaState === "loading" ? "Carregando categorias..." : "Cadastrar produto"}
          </button>
          <Link href="/products" className="font-mono text-[0.75rem] uppercase tracking-widest text-muted-foreground hover:text-[#8bcf16] transition-colors underline underline-offset-4">
            Cancelar
          </Link>
        </div>
      </form>
    </main>
  );
}
