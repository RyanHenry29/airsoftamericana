// language: TSX, file: apps/store/src/app/busca/page.tsx, target: Next.js App Router
// Busca de produtos (server-side): q + autocomplete no Header, filtros (marca/categoria/condição/disponibilidade/preço/especificações técnicas configuráveis por dados reais), ordenação, paginação, breadcrumbs e estados.
import Link from "next/link";
import type { Metadata } from "next";
import { ChevronRight, SlidersHorizontal } from "lucide-react";
import { Header } from "../components/Header";
import { CatalogFiltersToggle } from "../catalogo/CatalogFiltersToggle";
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

// Resultados de busca não entram no índice (mesmo conteúdo sob N queries) —
// mas seguem followable: o Googlebot precisa ler o noindex desta página.
// Canonical explícito em /busca: sem ele, a página herda o "/" do layout raiz
// (merge raso do Next) e todas as variantes ?q= apontariam para a home.
export const metadata: Metadata = {
  title: "Busca de produtos",
  description:
    "Busque réplicas, pistolas, coletes, BBs e acessórios no catálogo da Airsoft Americana — filtros por marca, categoria, condição, disponibilidade, preço e especificações técnicas.",
  keywords: ["busca airsoft", "procurar réplica", "pistola de airsoft", "colete tático", "BBs"],
  alternates: { canonical: "/busca" },
  robots: { index: false, follow: true },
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
  facets: { brands: [], categories: [], price: { minCents: 0, maxCents: 0 }, conditions: [], specs: [] },
};

const EMPTY_SETTINGS: CommercialSettings = {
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
};

type Params = {
  q?: string;
  categoria?: string;
  brand?: string;
  sort?: string;
  page?: string;
  minPrice?: string;
  maxPrice?: string;
  disponivel?: string;
  condicao?: string;
  specKey?: string;
  specValue?: string;
};

const CONDICOES = [
  { key: "", label: "Todas" },
  { key: "novo", label: "Novo" },
  { key: "usado", label: "Usado" },
  { key: "seminovo", label: "Seminovo revisado" },
];

async function fetchCatalog(qs: string): Promise<{ data: CatalogResult; ok: boolean }> {
  const url = API_URL + "/api/store/products?" + qs;
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return { data: EMPTY_RESULT, ok: false };
    return { data: (await res.json()) as CatalogResult, ok: true };
  } catch {
    return { data: EMPTY_RESULT, ok: false };
  }
}

export default async function BuscaPage({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  const params = await searchParams;
  const q = (params.q ?? "").trim();
  const categoria = (params.categoria ?? "").trim();
  const brand = (params.brand ?? "").trim();
  const sort = params.sort ?? "featured_first";
  const page = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const minPrice = (params.minPrice ?? "").trim();
  const maxPrice = (params.maxPrice ?? "").trim();
  const disponivel = params.disponivel ?? "";
  const condicao = (params.condicao ?? "").trim();
  const specKey = (params.specKey ?? "").trim();
  const specValue = (params.specValue ?? "").trim();

  const qs = new URLSearchParams();
  if (q) qs.set("q", q);
  if (categoria) qs.set("categoria", categoria);
  if (brand) qs.set("brand", brand);
  if (sort) qs.set("sort", sort);
  qs.set("page", String(page));
  qs.set("limit", "24");
  if (minPrice) qs.set("minPrice", minPrice);
  if (maxPrice) qs.set("maxPrice", maxPrice);
  if (disponivel) qs.set("disponivel", disponivel);
  if (condicao) qs.set("condicao", condicao);
  if (specKey) qs.set("specKey", specKey);
  if (specValue) qs.set("specValue", specValue);

  const [catalogRes, home] = await Promise.all([
    fetchCatalog(qs.toString()),
    storeGet<StoreHome>(API_URL + "/api/store/home", {
      banners: [], sections: [], departments: [], brands: [], featured: [], news: [], sale: [], bestsellers: [],
      settings: EMPTY_SETTINGS, totals: { products: 0 },
    }),
  ]);

  const result = catalogRes.data;
  const loadError = !catalogRes.ok;
  const settings = home.settings ?? EMPTY_SETTINGS;
  const products = result.items ?? [];
  const facets = result.facets ?? EMPTY_RESULT.facets;
  const total = result.total ?? 0;
  const totalPages = Math.max(1, result.pages ?? (Math.ceil(total / 24) || 1));
  const priceMin = facets.price?.minCents ?? 0;
  const priceMax = facets.price?.maxCents ?? 0;
  const condCounts = new Map((facets.conditions ?? []).map((c) => [c.key, c.count]));
  const specGroups = facets.specs ?? [];

  function buildHref(overrides: Record<string, string>): string {
    const next = new URLSearchParams(qs);
    for (const [key, value] of Object.entries(overrides)) {
      if (!value) next.delete(key);
      else next.set(key, value);
    }
    return "/busca?" + next.toString();
  }

  const activeBrand = facets.brands.find((b) => b.slug === brand);
  const activeCategory = facets.categories.find((c) => c.slug === categoria);
  const hasFilters = Boolean(categoria || brand || minPrice || maxPrice || disponivel || condicao || specKey || specValue);
  // Badge do botão "Filtros" no mobile (mesmo contrato de /catalogo): conta
  // os grupos ativos — preço é uma faixa só e a spec exige o par chave/valor.
  const activeCount =
    [categoria, brand, condicao].filter(Boolean).length +
    (minPrice || maxPrice ? 1 : 0) +
    (specKey && specValue ? 1 : 0) +
    (disponivel === "1" ? 1 : 0);
  const title = q ? "Busca: " + q : activeCategory?.name ?? activeBrand?.name ?? "Busca no catálogo";

  return (
    <main id="conteudo">
      <Header />

      <div className="container catalog-page">
        <nav className="breadcrumbs" aria-label="Navegação">
          <Link href="/">Início</Link>
          <ChevronRight size={13} strokeWidth={1.8} aria-hidden="true" />
          <Link href="/busca">Busca</Link>
          {(q || activeCategory || activeBrand) && (
            <>
              <ChevronRight size={13} strokeWidth={1.8} aria-hidden="true" />
              <span aria-current="page">
                {q ? `\u201C${q}\u201D` : activeCategory?.name ?? activeBrand?.name}
              </span>
            </>
          )}
        </nav>

        <div className="catalog">
          {/* O título vem antes dos filtros no HTML (igual em /catalogo): a
              hierarquia de cabeçalhos começa no h1 da página e os filtros
              vêm depois dele — sem salto h1 -> h3 no meio da lista. */}
          <header className="catalog__head">
            <div>
              <h1 className="catalog__title">{title}</h1>
              <p className="catalog__count" role="status" aria-live="polite" aria-atomic="true">
                {loadError ? "Não foi possível carregar os resultados agora." : `${total} ${total === 1 ? "produto encontrado" : "produtos encontrados"}`}
              </p>
            </div>

            <form className="catalog__sort" method="get" action="/busca" aria-label="Ordenar resultados">
              {q && <input type="hidden" name="q" value={q} />}
              {categoria && <input type="hidden" name="categoria" value={categoria} />}
              {brand && <input type="hidden" name="brand" value={brand} />}
              {minPrice && <input type="hidden" name="minPrice" value={minPrice} />}
              {maxPrice && <input type="hidden" name="maxPrice" value={maxPrice} />}
              {disponivel && <input type="hidden" name="disponivel" value={disponivel} />}
              {condicao && <input type="hidden" name="condicao" value={condicao} />}
              {specKey && <input type="hidden" name="specKey" value={specKey} />}
              {specValue && <input type="hidden" name="specValue" value={specValue} />}
              <label htmlFor="sort">Ordenar</label>
              <select id="sort" name="sort" defaultValue={sort}>
                {SORTS.map((s) => (
                  <option key={s.key} value={s.key}>{s.label}</option>
                ))}
              </select>
              <button type="submit" className="btn-primary btn-sm">Aplicar</button>
            </form>
          </header>

          <aside className="catalog__side" aria-label="Filtros">
            <CatalogFiltersToggle activeCount={activeCount}>
            <div className="filters__head">
              <span className="filters__head-title">
                <SlidersHorizontal size={15} strokeWidth={1.8} aria-hidden="true" /> Filtros
              </span>
              {(hasFilters || q) && (
                <Link href={q ? "/busca?q=" + encodeURIComponent(q) : "/busca"} className="filters__clear" aria-label="Limpar filtros da busca">
                  Limpar filtros
                </Link>
              )}
            </div>

            <form className="filters__group" action="/busca" method="get" role="search" aria-label="Refinar busca">
              <h2 className="filters__title" id="busca-termo-label">Termo</h2>
              {categoria && <input type="hidden" name="categoria" value={categoria} />}
              {brand && <input type="hidden" name="brand" value={brand} />}
              {sort && <input type="hidden" name="sort" value={sort} />}
              {minPrice && <input type="hidden" name="minPrice" value={minPrice} />}
              {maxPrice && <input type="hidden" name="maxPrice" value={maxPrice} />}
              {disponivel && <input type="hidden" name="disponivel" value={disponivel} />}
              {condicao && <input type="hidden" name="condicao" value={condicao} />}
              {specKey && <input type="hidden" name="specKey" value={specKey} />}
              {specValue && <input type="hidden" name="specValue" value={specValue} />}
              <label htmlFor="q" className="sr-only">Buscar produtos</label>
              <input
                id="q"
                name="q"
                type="search"
                defaultValue={q}
                placeholder="Ex.: pistola, colete, BBs"
                className="filters__input"
                autoComplete="off"
                spellCheck={false}
                enterKeyHint="search"
              />
              <button type="submit" className="btn-primary btn-sm" style={{ marginTop: 8, width: "100%" }}>Buscar</button>
            </form>

            {facets.categories.length > 0 && (
              <section className="filters__group">
                <h2 className="filters__title">Categoria</h2>
                <ul className="filters__list">
                  <li>
                    <Link href={buildHref({ categoria: "", page: "1" })} className={"filters__item " + (!categoria ? "is-active" : "")} aria-current={!categoria ? "true" : undefined}>
                      Todos <span aria-label={`Total: ${total}`}>{total}</span>
                    </Link>
                  </li>
                  {facets.categories.slice(0, 24).map((cat) => (
                    <li key={cat.id}>
                      <Link href={buildHref({ categoria: cat.slug, page: "1" })} className={"filters__item " + (categoria === cat.slug ? "is-active" : "")} aria-current={categoria === cat.slug ? "true" : undefined}>
                        {cat.name} <span aria-label={`${cat.count} produtos`}>{cat.count}</span>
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
                    <Link href={buildHref({ brand: "", page: "1" })} className={"filters__item " + (!brand ? "is-active" : "")} aria-current={!brand ? "true" : undefined}>
                      Todas
                    </Link>
                  </li>
                  {facets.brands.map((b) => (
                    <li key={b.id}>
                      <Link href={buildHref({ brand: b.slug, page: "1" })} className={"filters__item " + (brand === b.slug ? "is-active" : "")} aria-current={brand === b.slug ? "true" : undefined}>
                        {b.name} <span aria-label={`${b.count} produtos`}>{b.count}</span>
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
                        href={buildHref({ minPrice: range.min, maxPrice: range.max, page: "1" })}
                        className={"filters__item " + (minPrice === range.min && maxPrice === range.max ? "is-active" : "")}
                        aria-current={minPrice === range.min && maxPrice === range.max ? "true" : undefined}
                      >
                        {range.label}
                      </Link>
                    </li>
                  ))}
                  {(minPrice || maxPrice) && (
                    <li>
                      <Link href={buildHref({ minPrice: "", maxPrice: "", page: "1" })} className="filters__item">Qualquer preço</Link>
                    </li>
                  )}
                </ul>
                <p className="filters__hint">No resultado: {formatBRL(priceMin)} a {formatBRL(priceMax)}</p>
              </section>
            )}

            <section className="filters__group">
              <h2 className="filters__title">Condição</h2>
              <ul className="filters__list">
                {CONDICOES.map((c) => {
                  const count = c.key ? condCounts.get(c.key) : undefined;
                  return (
                    <li key={c.key || "all"}>
                      <Link href={buildHref({ condicao: c.key, page: "1" })} className={"filters__item " + (condicao === c.key ? "is-active" : "")} aria-current={condicao === c.key ? "true" : undefined}>
                        {c.label}{typeof count === "number" ? <> <span aria-label={`${count} produtos`}>{count}</span></> : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="filters__group">
              <h2 className="filters__title">Disponibilidade</h2>
              <ul className="filters__list">
                <li>
                  <Link href={buildHref({ disponivel: "", page: "1" })} className={"filters__item " + (!disponivel ? "is-active" : "")} aria-current={!disponivel ? "true" : undefined}>Todos</Link>
                </li>
                <li>
                  <Link href={buildHref({ disponivel: "1", page: "1" })} className={"filters__item " + (disponivel === "1" ? "is-active" : "")} aria-current={disponivel === "1" ? "true" : undefined}>Somente em estoque</Link>
                </li>
              </ul>
            </section>

            {specGroups.length > 0 && (
              <section className="filters__group">
                <h2 className="filters__title">Especificações técnicas</h2>
                {specKey && specValue && (
                  <p className="filters__hint" style={{ marginBottom: 8 }}>
                    Filtro ativo: <strong>{specValue}</strong>{" "}
                    <Link href={buildHref({ specKey: "", specValue: "", page: "1" })} className="filters__clear">remover</Link>
                  </p>
                )}
                {specGroups.map((g) => (
                  <div key={g.key} style={{ marginTop: 10 }}>
                    <h3 style={{ fontSize: 12, fontWeight: 700, margin: "0 0 4px", opacity: 0.9 }}>{g.label || g.key}</h3>
                    <ul className="filters__list">
                      {g.values.map((v) => {
                        const active = specKey === g.key && specValue === v.value;
                        return (
                          <li key={g.key + ":" + v.value}>
                            <Link
                              href={buildHref({ specKey: active ? "" : g.key, specValue: active ? "" : v.value, page: "1" })}
                              className={"filters__item " + (active ? "is-active" : "")}
                              aria-current={active ? "true" : undefined}
                              aria-label={`${v.value}, ${v.count} produtos${active ? ", filtro ativo" : ""}`}
                            >
                              {v.value} <span aria-hidden="true">{v.count}</span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </section>
            )}
            </CatalogFiltersToggle>
          </aside>

          <div className="catalog__main" aria-label="Resultados da busca">
            {loadError ? (
              <div className="catalog__empty" role="alert" aria-live="assertive">
                <p className="catalog__empty-num" aria-hidden="true">!</p>
                <h2>Não foi possível carregar a busca</h2>
                <p>Verifique sua conexão e tente novamente em instantes.</p>
                <Link href={q ? "/busca?q=" + encodeURIComponent(q) : "/busca"} className="btn-primary">Tentar novamente</Link>
              </div>
            ) : products.length === 0 ? (
              <div className="catalog__empty" role="status" aria-live="polite">
                <p className="catalog__empty-num" aria-hidden="true">0</p>
                <h2>{q || hasFilters ? "Nenhum produto encontrado" : "Busque no catálogo"}</h2>
                <p>
                  {q || hasFilters
                    ? "Tente outro termo, ajuste os filtros ou navegue por uma categoria."
                    : "Digite um termo na busca para encontrar produtos por nome ou categoria."}
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                  {(hasFilters || q) && <Link href="/busca" className="btn-primary">Limpar busca e filtros</Link>}
                  <Link href="/catalogo" className="btn-secondary">Ver catálogo</Link>
                </div>
              </div>
            ) : (
              <ul className="product-grid product-grid--dense" aria-label={`Produtos encontrados: ${total}`}>
                {products.map((product) => (
                  <ProductCard key={product.id} product={product} settings={settings} />
                ))}
              </ul>
            )}

            {!loadError && totalPages > 1 && (
              <nav className="pager" aria-label="Paginação de resultados">
                {page > 1 ? (
                  <Link href={buildHref({ page: String(page - 1) })} className="btn-secondary">{"\u2190"} Anterior</Link>
                ) : (
                  <span />
                )}
                <span className="pager__info">Página {page} de {totalPages}</span>
                {page < totalPages ? (
                  <Link href={buildHref({ page: String(page + 1) })} className="btn-secondary">Próxima {"\u2192"}</Link>
                ) : (
                  <span />
                )}
              </nav>
            )}
          </div>
        </div>
      </div>

      <SiteFooter settings={settings} />
    </main>
  );
}
