// language: TSX, file: apps/store/src/app/page.tsx, target: Next.js App Router
// Homepage dirigida pelo CMS: a ordem e a ativação das seções vêm de
// /api/store/home (homepage_sections). Títulos são editáveis no admin, com
// fallback real; vitrines sem seção declarada entram após a última seção de
// produtos. Zero dado inventado: tudo sai do banco ou da configuração da loja.
import Link from "next/link";
import type { Metadata } from "next";
import { Header } from "./components/Header";
import { AutoRefresh } from "./components/AutoRefresh";
import { HeroCarousel } from "./components/HeroCarousel";
import { ProductCard } from "./components/ProductCard";
import { SiteFooter } from "./components/SiteFooter";

import {
  API_URL,
  formatBRL,
  storeGet,
  type CommercialSettings,
  type StoreHome,
  type StoreProduct,
} from "./lib/store";

// Página pública da vitrine: revalidação de 60 s (Data Cache). O SSR
// não lê cookie nenhum — sessão, carrinho e conta são resolvidos no
// cliente — então a rota serve do cache sem perder estado de ninguém.
export const revalidate = 60;

// Home com metadata própria, no padrão das demais páginas públicas.
// `absolute` porque o template do layout repetiria a marca no título da raiz.
// A description espelha layout.tsx (generateMetadata): condições comerciais
// saem de /api/store/settings — nunca valor fixo default aqui.
export async function generateMetadata(): Promise<Metadata> {
  const s = await storeGet<CommercialSettings | null>(`${API_URL}/api/store/settings`, null);
  const pix = s?.pix_discount_percent ?? 0;
  const inst = s?.installments ?? 1;
  const free = s?.free_shipping_from_cents ?? 0;
  const pixBit = pix > 0 ? `PIX −${pix}% à vista, ` : "";
  const shipBit = free > 0 ? `frete grátis acima de ${formatBRL(free)}, ` : "";
  const instBit = inst > 1 ? `${inst}x sem juros, ` : "";
  const description = `Réplicas de airsoft, carabinas de pressão, upgrades, loadout e equipamentos táticos. ${pixBit}${shipBit}${instBit}envio para todo o Brasil.`.replace(
    /, $/,
    ". ",
  );
  return {
    title: { absolute: "Airsoft Americana" },
    description,
    alternates: { canonical: "/" },
  };
}

type SectionRow = StoreHome["sections"][number];

/** Seções de fallback quando a API não responde (espelha o seed do CMS). */
const DEFAULT_SECTIONS: SectionRow[] = [
  { id: "fb-hero", kind: "hero", title: "Campanha principal", subtitle: "", position: 0, config: {} },
  { id: "fb-featured", kind: "featured", title: "Destaques", subtitle: "", position: 1, config: {} },
  { id: "fb-news", kind: "news", title: "Novidades", subtitle: "", position: 2, config: {} },
  { id: "fb-bestsellers", kind: "bestsellers", title: "Mais vendidos", subtitle: "", position: 3, config: {} },
  { id: "fb-sale", kind: "sale", title: "Promoções", subtitle: "", position: 4, config: {} },
];

const PRODUCT_KINDS = new Set(["featured", "news", "bestsellers", "sale", "promo", "preowned", "soldout"]);
const EXTRA_VITRINES = ["news", "bestsellers", "sale", "preowned", "soldout"] as const;

// H1 da home: descreve a loja, não o banner da vez. A arte do banner entra
// como imagem (com o alt dela); trocar a campanha não troca o título da página.
const HOME_HEADING = "Airsoft Americana — airsoft, tiro esportivo e equipamentos táticos";

/** Vitrines por kind — kicker/título de fallback; o título da seção vence. */
function vitrineFor(kind: string, home: StoreHome): { kicker: string; title: string; products: StoreProduct[]; href?: string } | null {
  switch (kind) {
    case "featured":
      return { kicker: "Seleção da loja", title: "Destaques", products: home.featured };
    case "news":
      return { kicker: "Chegou agora", title: "Novidades", products: home.news };
    case "bestsellers":
      return { kicker: "Mais procurados", title: "Mais vendidos", products: home.bestsellers };
    case "sale":
    case "promo":
      return { kicker: "Ofertas por tempo", title: "Promoções", products: home.sale };
    case "preowned":
      return {
        kicker: "Usados e seminovos revisados",
        title: "Seminovos e usados",
        products: home.preowned ?? [],
        href: "/catalogo?condicao=seminovo&disponivel=1",
      };
    case "soldout":
      return {
        kicker: "Reposição em andamento",
        title: "Esgotados — avise-me",
        products: home.soldOut ?? [],
        href: "/catalogo?disponivel=0",
      };
    default:
      return null;
  }
}

function SectionHead({
  id,
  kicker,
  title,
  href,
  label,
}: {
  id?: string;
  kicker?: string;
  title: string;
  href?: string;
  label?: string;
}) {
  const linkLabel = label ?? "Ver tudo";
  return (
    <div className="sec-head">
      <div>
        {kicker && <span className="sec-kicker">{kicker}</span>}
        <h2 id={id} className="sec-title">
          {title}
        </h2>
      </div>
      {href && (
        <Link href={href} className="sec-link" aria-label={`${linkLabel}: ${title}`}>
          {linkLabel}
        </Link>
      )}
    </div>
  );
}

export default async function HomePage() {
  const home = await storeGet<StoreHome>(`${API_URL}/api/store/home`, {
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
  });

  const settingsFromHome = home.settings ?? ({} as CommercialSettings);
  const settings = {
    ...settingsFromHome,
    address: settingsFromHome.address ?? ({} as CommercialSettings["address"]),
  };
  const sections = home.sections.length > 0 ? home.sections : DEFAULT_SECTIONS;

  // Hero = carrossel de banners COM imagem, em tela cheia (a arte já traz o
  // texto dela). Banner sem imagem nunca ganha foto inventada: vira hero de
  // texto usando os campos do próprio banner.
  const heroBanners = home.banners.filter((b) => b.kind === "hero" || !b.kind);
  const imageOf = (b: StoreHome["banners"][number]) =>
    b.imageUploadId ? `/api/banners/image/${b.imageUploadId}` : b.imageDesktop;
  const heroSlides = heroBanners
    .map((b) => ({
      id: b.id,
      image: imageOf(b) ?? "",
      mobileImage: b.imageMobileUploadId
        ? `/api/banners/image/${b.imageMobileUploadId}`
        : b.imageMobile || undefined,
      href: b.link || undefined,
      alt: b.imageAlt?.trim() || b.title?.trim() || "Banner em destaque",
      subtitle: b.subtitle || undefined,
      ctaLabel: b.ctaLabel || undefined,
      textInImage: b.textInImage !== false,
      fit: b.fit === "cover" ? "cover" : "contain",
      focalX: b.focalX ?? 50,
      focalY: b.focalY ?? 50,
      width: b.imageWidth ?? undefined,
      height: b.imageHeight ?? undefined,
    }))
    .filter((s) => Boolean(s.image));
  const textBanner = heroSlides.length === 0 ? heroBanners[0] ?? null : null;
  const heroContent = textBanner
    ? {
        title: textBanner.title || "Equipamento para jogar com segurança e confiança",
        subtitle: textBanner.subtitle || "Airsoft, tiro esportivo e equipamentos táticos. Entrega para todo o Brasil.",
        ctaLabel: textBanner.ctaLabel || "Ver catálogo",
        link: textBanner.link || "/catalogo",
      }
    : null;

  const limitOf = (s: SectionRow) => {
    const n = Number(s.config?.limit);
    return Number.isFinite(n) && n > 0 ? n : 8;
  };

  function renderProductSection(section: SectionRow, key: string) {
    const vitrine = vitrineFor(section.kind, home);
    if (!vitrine || vitrine.products.length === 0) return null;
    const title = section.title?.trim() || vitrine.title;
    const headingId = `sec-${key}-title`;
    return (
      <section key={key} className="block" aria-labelledby={headingId}>
        <SectionHead
          id={headingId}
          kicker={vitrine.kicker}
          title={title}
          href={vitrine.href ?? "/catalogo?disponivel=1"}
          label="Ver tudo"
        />
        <ul className="product-grid" aria-label={title}>
          {vitrine.products.slice(0, limitOf(section)).map((product) => (
            <ProductCard key={product.id} product={product} settings={settings} />
          ))}
        </ul>
      </section>
    );
  }

  // O hero (carrossel ou texto) carrega o único H1 da home: se o CMS declarar
  // a seção "hero" mais de uma vez, só a primeira renderiza.
  let heroRendered = false;

  function renderSection(section: SectionRow, index: number): React.ReactNode[] {
    const key = `${section.kind}-${section.id ?? index}`;

    switch (section.kind) {
      case "hero":
        if (heroRendered) return [];
        heroRendered = true;
        if (heroSlides.length > 0) {
          return [<HeroCarousel key={key} slides={heroSlides} heading={HOME_HEADING} />];
        }
        if (!heroContent) return [];
        return [
          <section key={key} className="hero hero--solo" aria-labelledby="hero-title">
            <div className="hero__grid">
              <div className="hero__copy">
                <h1 id="hero-title" className="hero__title">
                  {heroContent.title}
                </h1>
                <p className="hero__sub">{heroContent.subtitle}</p>
                <div className="hero__actions">
                  <Link href={heroContent.link} className="btn-primary btn-lg">
                    {heroContent.ctaLabel}
                  </Link>
                </div>
              </div>
            </div>
          </section>,
        ];

      case "brands":
        if (home.brands.length === 0) return [];
        {
          const brandsTitle = section.title?.trim() || "Marcas";
          const brandsHeadingId = `sec-${key}-title`;
          return [
            <section key={key} className="block" aria-labelledby={brandsHeadingId}>
              <SectionHead
                id={brandsHeadingId}
                kicker="Quem a loja trabalha"
                title={brandsTitle}
                href="/catalogo"
                label="Ver catálogo"
              />
              <ul className="brand-grid" aria-label={brandsTitle}>
                {home.brands.slice(0, limitOf(section)).map((brand) => (
                  <li key={brand.id}>
                    <Link
                      href={`/marca/${brand.slug}`}
                      className="brand-tile"
                      aria-label={`${brand.name}${brand.productCount > 0 ? `, ${brand.productCount} produtos` : ""}`}
                    >
                      <span className="brand-tile__name">{brand.name}</span>
                      <span className="brand-tile__count">
                        {brand.productCount > 0 ? `${brand.productCount} produtos` : "Ver produtos"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>,
          ];
        }

      default: {
        // kinds de vitrine renderizam pelo mapa; desconhecidos são ignorados
        const node = PRODUCT_KINDS.has(section.kind) ? renderProductSection(section, key) : null;
        return node ? [node] : [];
      }
    }
  }

  // Vitrines que o CMS não declarou (ex.: seed só traz "featured") continuam
  // visíveis: entram logo após a última seção de produtos (ou após o hero,
  // se nenhuma vitrine estiver declarada).
  const declared = new Set(sections.map((s) => s.kind));
  const extras: React.ReactNode[] = [];
  for (const kind of EXTRA_VITRINES) {
    if (declared.has(kind)) continue;
    const auto: SectionRow = { id: `auto-${kind}`, kind, title: "", subtitle: "", position: -1, config: {} };
    const node = renderProductSection(auto, `auto-${kind}`);
    if (node) extras.push(node);
  }

  let injectAt = -1;
  sections.forEach((s, i) => {
    if (PRODUCT_KINDS.has(s.kind)) injectAt = i;
  });
  if (injectAt < 0) {
    injectAt = sections.findIndex((s) => s.kind === "hero");
  }

  const rendered: React.ReactNode[] = [];

  // Banner com imagem mas sem seção "hero" declarada no CMS: o carrossel
  // entra no topo do mesmo jeito — banner ativo nunca fica invisível.
  if (heroSlides.length > 0 && !sections.some((s) => s.kind === "hero")) {
    rendered.push(<HeroCarousel key="hero-auto" slides={heroSlides} heading={HOME_HEADING} />);
  }

  // Sem banner ativo no CMS a home ficava sem H1 e sem entrada comercial clara.
  // O hero de texto usa o mesmo vocabulário do head da loja e do rodapé — nada
  // de imagem, número ou promessa inventada.
  if (heroSlides.length === 0 && !heroContent) {
    rendered.push(
      <section key="hero-fallback" className="hero hero--solo" aria-labelledby="hero-title">
        <div className="hero__grid">
          <div className="hero__copy">
            <span className="hero__eyebrow">Airsoft Americana</span>
            <h1 id="hero-title" className="hero__title">
              Réplicas de airsoft e equipamentos táticos
            </h1>
            <p className="hero__sub">
              Carabinas de pressão, upgrades e loadout com entrega para todo o Brasil.
            </p>
            <div className="hero__actions">
              <Link href="/catalogo" className="btn-primary btn-lg">
                Ver catálogo
              </Link>
              <Link href="/por-que-comprar" className="btn-secondary hero__secondary">
                Por que comprar aqui
              </Link>
            </div>
          </div>
        </div>
      </section>,
    );
  }

  if (injectAt < 0) rendered.push(...extras);
  sections.forEach((section, index) => {
    rendered.push(...renderSection(section, index));
    if (index === injectAt) rendered.push(...extras);
  });

  const hasContentSections = rendered.some((node) => {
    if (!node || typeof node !== "object" || !("key" in node)) return false;
    const k = String((node as { key?: unknown }).key ?? "");
    return !k.startsWith("hero");
  });

  return (
    <main id="conteudo" className="page-shell">
      <AutoRefresh />
      <Header />
      {rendered}
      {!hasContentSections && (
        <section className="block" aria-labelledby="home-empty-title">
          <div className="sec-head">
            <div>
              <span className="sec-kicker">Catálogo</span>
              <h2 id="home-empty-title" className="sec-title">
                Nenhum produto para mostrar agora
              </h2>
            </div>
          </div>
          <p className="hero__sub">
            Assim que novos produtos estiverem disponíveis, eles aparecem aqui. Enquanto isso, você pode explorar o catálogo completo.
          </p>
          <div className="hero__actions">
            <Link href="/catalogo" className="btn-primary">
              Ir para o catálogo
            </Link>
          </div>
        </section>
      )}
      <SiteFooter settings={settings} />
    </main>
  );
}
