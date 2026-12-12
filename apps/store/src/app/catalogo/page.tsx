// language: TSX, file: apps/store/src/app/catalogo/page.tsx, target: Next.js App Router
// Catálogo com filtros laterais reais (facetas da API), ordenação, paginação e grade densa com foto.
import Link from "next/link";
import type { Metadata } from "next";
import { ChevronRight, SlidersHorizontal, X } from "lucide-react";
import { Header } from "../components/Header";
import { CatalogFiltersToggle } from "./CatalogFiltersToggle";
import { ProductCard } from "../components/ProductCard";
import { SiteFooter } from "../components/SiteFooter";
import {
  API_URL,
  formatBRL,
  storeGet,
  type CatalogResult,
  type CommercialSettings,
  type StoreHome,
} from "../lib/store";
import { PRICE_BANDS } from "../lib/filters";

// Página pública da vitrine: revalidação de 60 s (Data Cache). O SSR
// não lê cookie nenhum — sessão, carrinho e conta são resolvidos no
// cliente — então a rota serve do cache sem perder estado de ninguém.
export const revalidate = 60;

// Canonical fixo em /catalogo: as variantes com ?categoria/?brand/?q vivem todas
// nesta raiz (o redirect de /departamento/* aponta para cá) — nenhuma outra URL
// disputa a mesma grade.
export const metadata: Metadata = {
  title: "Catálogo de airsoft, réplicas e equipamentos táticos",
  description:
    "Catálogo da Airsoft Americana: réplicas, pistolas, coletes, BBs e acessórios com filtros de marca, categoria, condição, disponibilidade e preço. Envio para todo o Brasil.",
  keywords: [
    "catálogo de airsoft",
    "réplica de airsoft",
    "pistola de airsoft",
    "colete tático",
    "BBs e acessórios",
    "loja de airsoft",
  ],
  alternates: { canonical: "/catalogo" },
};

const SORTS = [
  { key: "featured_first", label: "Relevância" },
  { key: "price_asc", label: "Menor preço" },
  { key: "price_desc", label: "Maior preço" },
  { key: "name_asc", label: "Nome (A–Z)" },
  { key: "news", label: "Novidades" },
  { key: "bestsellers", label: "Mais vendidos" },
];

const EMPTY_RESULT: CatalogResult = {
  items: [],
  total: 0,
  page: 1,
  limit: 24,
  pages: 1,
  facets: { brands: [], categories: [], price: { minCents: 0, maxCents: 0 } },
};

type Params = {
  categoria?: string;
  brand?: string;
  sort?: string;
  page?: string;
  q?: string;
  minPrice?: string;
  maxPrice?: string;
  disponivel?: string;
  condicao?: string;
  specKey?: string;
  specValue?: string;
};

export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  const params = await searchParams;
  const categoria = params?.categoria ?? "";
  const brand = params?.brand ?? "";
  const sort = params?.sort ?? "featured_first";
  const page = Math.max(1, Number(params?.page ?? 1) || 1);
  const q = params?.q ?? "";
  const minPrice = params?.minPrice ?? "";
  const maxPrice = params?.maxPrice ?? "";
  // Padrão comercial: vitrine começa com o que dá para comprar. Esgotados
  // continuam acessíveis pelo filtro "Todos" e pela seção própria da home.
  // Padrão: mostrar tudo (inclui esgotados com "Avise-me"). Filtrar só
  // pelos em estoque é escolha do cliente no filtro — catálogo vazio de
  // cara parece loja quebrada.
  const disponivel = params?.disponivel ?? "";
  const condicao = params?.condicao ?? "";
  const specKey = params?.specKey ?? "";
  const specValue = params?.specValue ?? "";

  const query = new URLSearchParams({ limit: "24", page: String(page), sort });
  if (categoria) query.set("categoria", categoria);
  if (brand) query.set("brand", brand);
  if (q) query.set("q", q);
  if (minPrice) query.set("minPrice", minPrice);
  if (maxPrice) query.set("maxPrice", maxPrice);
  if (disponivel) query.set("disponivel", disponivel);
  if (condicao) query.set("condicao", condicao);
  if (specKey && specValue) {
    query.set("specKey", specKey);
    query.set("specValue", specValue);
  }

  const [home, data] = await Promise.all([
    storeGet<StoreHome>(`${API_URL}/api/store/home`, {
      banners: [],
      sections: [],
      departments: [],
      brands: [],
      featured: [],
      news: [],
      sale: [],
      bestsellers: [],
      settings: {
        pix_discount_percent: 0,
        installments: 1,
        installment_interest_free: false,
        min_installment_cents: 0,
        free_shipping_from_cents: 0,
        shipping_carriers: [],
        whatsapp: "",
        email: "",
        address: { street: "", district: "", city: "", state: "", zip: "" },
        service_hours: "",
        social: { instagram: "", whatsapp: "" },
        announcement: "",
      },
      totals: { products: 0 },
    }),
    storeGet<CatalogResult>(`${API_URL}/api/store/products?${query.toString()}`, EMPTY_RESULT),
  ]);

  const settings: CommercialSettings = home.settings;
  const products = data.items ?? [];
  const total = data.total ?? 0;
  const totalPages = Math.max(1, data.pages ?? 1);
  const facets = data.facets ?? EMPTY_RESULT.facets;

  const activeCategory = facets.categories.find((c) => c.slug === categoria || c.id === categoria);
  const activeBrand = facets.brands.find((b) => b.slug === brand || b.id === brand);
  const priceMin = facets.price?.minCents ?? 0;
  const priceMax = facets.price?.maxCents ?? 0;

  const buildHref = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams();
    const cat = patch.categoria !== undefined ? patch.categoria : categoria;
    const br = patch.brand !== undefined ? patch.brand : brand;
    const so = patch.sort ?? sort;
    const pg = patch.page ?? "1";
    const mn = patch.minPrice !== undefined ? patch.minPrice : minPrice;
    const mx = patch.maxPrice !== undefined ? patch.maxPrice : maxPrice;
    const av = patch.disponivel !== undefined ? patch.disponivel : disponivel;
    const cd = patch.condicao !== undefined ? patch.condicao : condicao;
    const sk = patch.specKey !== undefined ? patch.specKey : specKey;
    const sv = patch.specValue !== undefined ? patch.specValue : specValue;
    const term = patch.q !== undefined ? patch.q : q;
    if (cat) next.set("categoria", cat);
    if (br) next.set("brand", br);
    if (mn) next.set("minPrice", mn);
    if (mx) next.set("maxPrice", mx);
    if (av) next.set("disponivel", av);
    if (cd) next.set("condicao", cd);
    if (sk && sv) {
      next.set("specKey", sk);
      next.set("specValue", sv);
    }
    if (term) next.set("q", term);
    next.set("sort", so);
    next.set("page", pg);
    return `/catalogo?${next.toString()}`;
  };

  const hasFilter = Boolean(
    categoria || brand || q || minPrice || maxPrice || (disponivel && disponivel !== "1") || condicao || specKey,
  );
  const activeCount =
    [categoria, brand, minPrice, condicao, specKey].filter(Boolean).length + (disponivel === "0" ? 1 : 0);

  // Chips removíveis dos filtros ativos: cada chip é um Link para a mesma
  // URL sem aquele parâmetro (buildHref), mantendo os demais intactos.
  const condicaoLabels: Record<string, string> = {
    novo: "Novo",
    usado: "Usado",
    seminovo: "Seminovo revisado",
  };

  let priceLabel = "";
  if (minPrice || maxPrice) {
    const band = PRICE_BANDS.find((r) => r.min === minPrice && r.max === maxPrice);
    const minCents = Number(minPrice);
    const maxCents = Number(maxPrice);
    if (band) priceLabel = band.label;
    else if (minPrice && maxPrice && Number.isFinite(minCents) && Number.isFinite(maxCents))
      priceLabel = `${formatBRL(minCents)} a ${formatBRL(maxCents)}`;
    else if (maxPrice && Number.isFinite(maxCents)) priceLabel = `Até ${formatBRL(maxCents)}`;
    else if (minPrice && Number.isFinite(minCents)) priceLabel = `A partir de ${formatBRL(minCents)}`;
    else priceLabel = "Faixa de preço";
  }

  const specLabel = facets.specs?.find((s) => s.key === specKey)?.label ?? specKey;

  const activeChips: { key: string; label: string; href: string }[] = [];
  if (categoria)
    activeChips.push({
      key: "categoria",
      label: activeCategory?.name ?? categoria,
      href: buildHref({ categoria: "", page: "1" }),
    });
  if (brand)
    activeChips.push({ key: "brand", label: activeBrand?.name ?? brand, href: buildHref({ brand: "", page: "1" }) });
  if (q) activeChips.push({ key: "q", label: `Busca: “${q}”`, href: buildHref({ q: "", page: "1" }) });
  if (minPrice || maxPrice)
    activeChips.push({
      key: "preco",
      label: priceLabel,
      href: buildHref({ minPrice: "", maxPrice: "", page: "1" }),
    });
  if (condicao)
    activeChips.push({
      key: "condicao",
      label: condicaoLabels[condicao] ?? condicao,
      href: buildHref({ condicao: "", page: "1" }),
    });
  if (disponivel)
    activeChips.push({
      key: "disponivel",
      label: disponivel === "1" ? "Só em estoque" : "Todos (inclui esgotados)",
      href: buildHref({ disponivel: "", page: "1" }),
    });
  if (specKey)
    activeChips.push({
      key: "spec",
      label: specValue ? `${specLabel}: ${specValue}` : specLabel,
      href: buildHref({ specKey: "", specValue: "", page: "1" }),
    });

  return (
    <main id="conteudo" className="page-shell">
      <Header />

      <nav className="crumbs" aria-label="Trilha de navegação">
        <Link href="/">Início</Link>
        <ChevronRight size={12} />
        <Link href="/catalogo">Catálogo</Link>
        {activeCategory && (
          <>
            <ChevronRight size={12} />
            <span>{activeCategory.name}</span>
          </>
        )}
        {activeBrand && (
          <>
            <ChevronRight size={12} />
            <span>{activeBrand.name}</span>
          </>
        )}
      </nav>

      <div className="catalog">
        {/* O título vem antes dos filtros no HTML: a hierarquia de cabeçalhos
            começa no h1 da página e os filtros ficam depois dele. */}
        <header className="catalog__head">
          <div>
            <h1 className="catalog__title">
              {activeCategory?.name ?? activeBrand?.name ?? (q ? `“${q}”` : "Catálogo")}
            </h1>
            <p className="catalog__count">
              {total} {total === 1 ? "produto encontrado" : "produtos encontrados"}
            </p>
          </div>

          <form className="catalog__sort" method="get">
            {categoria && <input type="hidden" name="categoria" value={categoria} />}
            {brand && <input type="hidden" name="brand" value={brand} />}
            {q && <input type="hidden" name="q" value={q} />}
            {minPrice && <input type="hidden" name="minPrice" value={minPrice} />}
            {maxPrice && <input type="hidden" name="maxPrice" value={maxPrice} />}
            {disponivel && <input type="hidden" name="disponivel" value={disponivel} />}
            {condicao && <input type="hidden" name="condicao" value={condicao} />}
            <label htmlFor="sort">Ordenar</label>
            <select id="sort" name="sort" defaultValue={sort}>
              {SORTS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
            <button type="submit" className="btn-primary btn-sm">
              Aplicar
            </button>
          </form>
        </header>

        <aside className="catalog__side">
          <CatalogFiltersToggle activeCount={activeCount}>
          <div className="filters__head">
            <SlidersHorizontal size={16} aria-hidden="true" />
            <span className="filters__head-title">Filtros</span>
            {hasFilter && (
              <Link href="/catalogo" className="filters__clear">
                limpar
              </Link>
            )}
          </div>

          {facets.categories.length > 0 && (
            <section className="filters__group">
              <h2 className="filters__title">Categoria</h2>
              <ul className="filters__list">
                <li>
                  <Link
                    prefetch={false}

                    href={buildHref({ categoria: "", page: "1" })}
                    className={`filters__item ${!categoria ? "is-active" : ""}`}
                  >
                    Todas
                    <span>{total}</span>
                  </Link>
                </li>
                {facets.categories.slice(0, 24).map((cat) => (
                  <li key={cat.id}>
                    <Link
                      prefetch={false}

                      href={buildHref({ categoria: cat.slug, page: "1" })}
                      className={`filters__item ${categoria === cat.slug ? "is-active" : ""}`}
                    >
                      {cat.name}
                      <span>{cat.count}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {facets.brands.length > 0 && (
            <section className="filters__group">
              <h2 className="filters__title">Marca</h2>
              <ul className="filters__list">
                <li>
                  <Link
                    prefetch={false}

                    href={buildHref({ brand: "", page: "1" })}
                    className={`filters__item ${!brand ? "is-active" : ""}`}
                  >
                    Todas
                  </Link>
                </li>
                {facets.brands.map((b) => (
                  <li key={b.id}>
                    <Link
                      prefetch={false}

                      href={buildHref({ brand: b.slug, page: "1" })}
                      className={`filters__item ${brand === b.slug ? "is-active" : ""}`}
                    >
                      {b.name}
                      <span>{b.count}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {priceMax > priceMin && (
            <section className="filters__group">
              <h2 className="filters__title">Faixa de preço</h2>
              <ul className="filters__list">
                {PRICE_BANDS.map((range) => (
                  <li key={range.label}>
                    <Link
                      prefetch={false}

                      href={buildHref({ minPrice: range.min, maxPrice: range.max, page: "1" })}
                      className={`filters__item ${
                        minPrice === range.min && maxPrice === range.max ? "is-active" : ""
                      }`}
                    >
                      {range.label}
                    </Link>
                  </li>
                ))}
              </ul>
              <p className="filters__hint">
                De {formatBRL(priceMin)} a {formatBRL(priceMax)}
              </p>
            </section>
          )}

          <section className="filters__group">
            <h2 className="filters__title">Condição</h2>
            <ul className="filters__list">
              {[
                { key: "", label: "Todas" },
                { key: "novo", label: "Novo" },
                { key: "usado", label: "Usado" },
                { key: "seminovo", label: "Seminovo revisado" },
              ].map((c) => (
                <li key={c.key || "all"}>
                  <Link
                    prefetch={false}

                    href={buildHref({ condicao: c.key, page: "1" })}
                    className={`filters__item ${condicao === c.key ? "is-active" : ""}`}
                  >
                    {c.label}
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <section className="filters__group">
            <h2 className="filters__title">Disponibilidade</h2>
            <ul className="filters__list">
              <li>
                <Link
                  prefetch={false}
                  href={buildHref({ disponivel: "1", page: "1" })}
                  className={`filters__item ${disponivel === "1" ? "is-active" : ""}`}
                >
                  Só em estoque
                </Link>
              </li>
              <li>
                <Link
                  prefetch={false}
                  href={buildHref({ disponivel: "0", page: "1" })}
                  className={`filters__item ${disponivel === "0" ? "is-active" : ""}`}
                >
                  Todos (inclui esgotados)
                </Link>
              </li>
            </ul>
          </section>

          {(facets.specs ?? []).map((spec) => (
            <section key={spec.key} className="filters__group">
              <h2 className="filters__title">{spec.label}</h2>
              <ul className="filters__list">
                <li>
                  <Link
                    prefetch={false}
                    href={buildHref({ specKey: "", specValue: "", page: "1" })}
                    className={`filters__item ${specKey !== spec.key ? "is-active" : ""}`}
                  >
                    Todas
                  </Link>
                </li>
                {spec.values.map((v) => (
                  <li key={v.value}>
                    <Link
                      prefetch={false}
                      href={buildHref({ specKey: spec.key, specValue: v.value, page: "1" })}
                      className={`filters__item ${specKey === spec.key && specValue === v.value ? "is-active" : ""}`}
                    >
                      {v.value}
                      <span>{v.count}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          </CatalogFiltersToggle>
        </aside>

        <div className="catalog__main">
          {activeChips.length > 0 && (
            <div
              aria-label="Filtros ativos"
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: "0.5rem",
                marginBottom: "1.25rem",
              }}
            >
              <ul
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: "0.5rem",
                  listStyle: "none",
                  margin: 0,
                  padding: 0,
                }}
              >
                {activeChips.map((chip) => (
                  <li key={chip.key}>
                    <Link
                      prefetch={false}
                      href={chip.href}
                      aria-label={`Remover filtro ${chip.label}`}
                      title={`Remover filtro ${chip.label}`}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.4rem",
                        minHeight: "44px",
                        padding: "0.4rem 0.7rem",
                        border: "1px solid var(--line)",
                        background: "var(--panel)",
                        color: "var(--foreground)",
                        textDecoration: "none",
                        fontSize: "0.82rem",
                      }}
                    >
                      <span>{chip.label}</span>
                      <X size={14} aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
              <Link
                href="/catalogo"
                className="filters__clear"
                style={{ marginLeft: 0, display: "inline-flex", alignItems: "center", minHeight: "44px" }}
              >
                Limpar tudo
              </Link>
            </div>
          )}

          {products.length === 0 ? (
            <div className="catalog__empty">
              <p className="catalog__empty-num">0</p>
              <h2>Nenhum produto com esses filtros</h2>
              <p>Tente limpar a busca ou navegar por uma categoria.</p>
              <Link href="/catalogo" className="btn-primary">
                Limpar filtros
              </Link>
            </div>
          ) : (
            <ul className="product-grid product-grid--dense">
              {products.map((product) => (
                <ProductCard key={product.id} product={product} settings={settings} />
              ))}
            </ul>
          )}

          {totalPages > 1 && (
            <nav className="pager" aria-label="Paginação">
              {page > 1 ? (
                <Link href={buildHref({ page: String(page - 1) })} prefetch={false} className="btn-secondary">
                  ← Anterior
                </Link>
              ) : (
                <span />
              )}
              <span className="pager__info">
                Página {page} de {totalPages}
              </span>
              {page < totalPages ? (
                <Link href={buildHref({ page: String(page + 1) })} prefetch={false} className="btn-secondary">
                  Próxima →
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </div>
      </div>

      <SiteFooter settings={settings} />
    </main>
  );
}
