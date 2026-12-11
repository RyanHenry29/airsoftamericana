// language: TSX, file: apps/store/src/app/[slug]/page.tsx, target: Next.js App Router
// PDP comercial: galeria com foto real, preço, PIX, parcelamento, frete por CEP,
// ficha técnica, produtos relacionados e breadcrumb de navegação.
import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChevronRight, MessageCircle, ShieldCheck, Truck, Zap } from "lucide-react";
import { Header } from "../components/Header";
import { ProductCard } from "../components/ProductCard";
import { SiteFooter } from "../components/SiteFooter";
import { Gallery } from "./Gallery";
import { AddToCart } from "./AddToCart";
import { ReviewForm } from "./ReviewForm";
import { QuestionForm } from "./QuestionForm";
import { ShippingQuote } from "./ShippingQuote";
import {
  API_URL,
  formatBRL,
  installmentsFor,
  pixPrice,
  storeGet,
  type CommercialSettings,
  type StoreHome,
  type StoreProduct,
} from "../lib/store";
import { OG_IMAGE } from "../lib/seo";

// Página pública da vitrine: revalidação de 60 s (Data Cache). O SSR
// não lê cookie nenhum — sessão, carrinho e conta são resolvidos no
// cliente — então a rota serve do cache sem perder estado de ninguém.
export const revalidate = 60;

type PdpProduct = StoreProduct & {
  specs?: { id: string; key: string; label: string; value: string; position: number }[];
};

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://airsoftamericana.vercel.app";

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

async function getProduct(slug: string): Promise<PdpProduct | null> {
  const product = await storeGet<PdpProduct | null>(
    `${API_URL}/api/store/products/${encodeURIComponent(slug)}`,
    null,
  );
  return product;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProduct(slug);
  // Slug inexistente: 404 de verdade, fora do índice. Sem isso a rota
  // respondia 200 indexável com o título do próprio slug.
  if (!product) {
    return {
      title: "Página não encontrada",
      description: "O produto não existe ou saiu do catálogo da Airsoft Americana.",
      alternates: { canonical: `/${slug}` },
      robots: { index: false, follow: false },
    };
  }
  const name = product.name;
  // Descrição limitada (~160c, corte em palavra): texto cru do legado chegava
  // com 900+ caracteres para meta/OG, cortado no meio da palavra.
  const clampDesc = (text: string | null | undefined): string => {
    const t = (text ?? "").replace(/\s+/g, " ").trim();
    if (!t) return "";
    if (t.length <= 160) return t;
    const cut = t.slice(0, 157);
    const lastSpace = cut.lastIndexOf(" ");
    return `${(lastSpace > 80 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
  };
  const description =
    clampDesc(product.shortDescription) ||
    clampDesc(product.description) ||
    `${name} — airsoft e equipamentos táticos na Airsoft Americana.`;
  const image = product?.images?.[0]?.url;
  // Tags do banco viram termos de busca reais (nada de lista inventada);
  // dedupe case-insensitive evita "M4 airsoft" + "airsoft" redundantes.
  const tagTerms = (product?.tags ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const rawKeywords = [
    name,
    ...(product?.brandName ? [product.brandName] : []),
    ...(product?.categoryName ? [product.categoryName] : []),
    ...tagTerms,
    "airsoft",
  ];
  return {
    title: name,
    description,
    keywords: rawKeywords.filter((k, i) => rawKeywords.findIndex((x) => x.toLowerCase() === k.toLowerCase()) === i),
    alternates: { canonical: `/${slug}` },
    openGraph: {
      // Next não aceita og:type "product" no MetadataField desta versão;
      // website + product:price:* via otherProperties é o máximo suportado.
      type: "website",
      title: name,
      description,
      url: `/${slug}`,
      // Imagem única: foto do produto; sem foto, a arte de marca.
      images: image ? [{ url: image, alt: name }] : [OG_IMAGE],
      ...(product.priceCents > 0
        ? {
            otherProperties: {
              "product:price:amount": (product.priceCents / 100).toFixed(2),
              "product:price:currency": "BRL",
            },
          }
        : {}),
    },
    twitter: {
      card: "summary_large_image",
      title: name,
      description,
      images: image ? [image] : [OG_IMAGE.url],
    },
  };
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [product, home, reviewsData, questionsData] = await Promise.all([
    getProduct(slug),
    storeGet<StoreHome>(`${API_URL}/api/store/home`, {
      banners: [],
      sections: [],
      departments: [],
      brands: [],
      featured: [],
      news: [],
      sale: [],
      bestsellers: [],
      settings: EMPTY_SETTINGS,
      totals: { products: 0 },
    }),
    storeGet<{ reviews: Array<{ id: string; rating: number; title: string | null; body: string; customerName: string; createdAt: string }>; average: number; count: number }>(
      `${API_URL}/api/store/products/${encodeURIComponent(slug)}/reviews`,
      { reviews: [], average: 0, count: 0 },
    ),
    storeGet<{ questions: Array<{ id: string; question: string; answer: string | null; customerName: string; createdAt: string; answeredAt: string | null }>; count: number }>(
      `${API_URL}/api/store/products/${encodeURIComponent(slug)}/questions`,
      { questions: [], count: 0 },
    ),
  ]);

  if (!product) {
    // 404 com status HTTP correto (antes: 200 indexável). O casco da loja
    // vem do not-found.tsx deste mesmo segmento.
    notFound();
  }

  const settings = home.settings;
  const variants = product.variants ?? [];
  const first = variants[0];
  const price = product.priceCents;
  const listPrice = product.listPriceCents;
  const hasDiscount = listPrice > price && price > 0;
  const pix = pixPrice(price, settings);
  const waNumber = (settings.social?.whatsapp || settings.whatsapp || "").replace(/\D/g, "");
  const waHref = waNumber
    ? `https://wa.me/${waNumber}?text=${encodeURIComponent(`Olá! Tenho uma dúvida sobre o produto ${product.name}.`)}`
    : null;
  const inst = installmentsFor(price, settings);
  const out = product.available <= 0;
  const specs = product.specs ?? [];

  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Início", item: `${SITE_URL}/` },
      { "@type": "ListItem", position: 2, name: "Catálogo", item: `${SITE_URL}/catalogo` },
      ...(product.categoryName && product.categorySlug
        ? [{ "@type": "ListItem", position: 3, name: product.categoryName, item: `${SITE_URL}/catalogo?categoria=${product.categorySlug}` }]
        : []),
      { "@type": "ListItem", position: product.categoryName && product.categorySlug ? 4 : 3, name: product.name, item: `${SITE_URL}/${product.slug}` },
    ],
  };

  const answeredQuestions = questionsData.questions.filter((q) => q.answer);
  const qaJsonLd = answeredQuestions.length > 0
    ? {
        "@context": "https://schema.org",
        "@type": "QAPage",
        mainEntity: {
          "@type": "ItemList",
          itemListElement: answeredQuestions.map((q, i) => ({
            "@type": "ListItem",
            position: i + 1,
            item: {
              "@type": "Question",
              name: q.question,
              text: q.question,
              author: { "@type": "Person", name: q.customerName },
              dateCreated: q.createdAt,
              answerCount: 1,
              acceptedAnswer: {
                "@type": "Answer",
                text: q.answer,
                author: { "@type": "Organization", name: "Airsoft Americana" },
                ...(q.answeredAt ? { dateCreated: q.answeredAt } : {}),
              },
            },
          })),
        },
      }
    : null;

  const productJsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    sku: first?.sku,
    description: product.description || product.shortDescription || undefined,
    image: product.images?.map((i) => i.url),
    brand: product.brandName ? { "@type": "Brand", name: product.brandName } : undefined,
    ...(reviewsData.count > 0
      ? { aggregateRating: { "@type": "AggregateRating", ratingValue: reviewsData.average.toFixed(1), reviewCount: reviewsData.count } }
      : {}),
    offers: {
      "@type": "Offer",
      url: `${SITE_URL}/${product.slug}`,
      seller: { "@type": "Organization", name: "Airsoft Americana", url: SITE_URL },
      priceCurrency: "BRL",
      price: (price / 100).toFixed(2),
      priceValidUntil: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      availability: out ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
      itemCondition:
        product.condicao === "usado"
          ? "https://schema.org/UsedCondition"
          : product.condicao === "seminovo"
            ? "https://schema.org/RefurbishedCondition"
            : "https://schema.org/NewCondition",
    },
  };

  return (
    <main className="page-shell">
      <Header />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(productJsonLd).replace(/</g, "\\u003c") }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd).replace(/</g, "\\u003c") }}
      />
      {qaJsonLd ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(qaJsonLd).replace(/</g, "\\u003c") }}
        />
      ) : null}

      <nav className="crumbs" aria-label="Trilha de navegação">
        <Link href="/">Início</Link>
        <ChevronRight size={12} />
        <Link href="/catalogo">Catálogo</Link>
        {product.categoryName && (
          <>
            <ChevronRight size={12} />
            <Link href={`/catalogo?categoria=${product.categorySlug}`}>{product.categoryName}</Link>
          </>
        )}
        <ChevronRight size={12} />
        <span>{product.name}</span>
      </nav>

      <div className="pdp">
        <div className="pdp__media">
          <Gallery images={product.images ?? []} name={product.name} />
        </div>

        <div className="pdp__info">
          {product.brandName && (
            <Link href={`/marca/${product.brandSlug}`} className="pdp__brand">
              {product.brandName}
            </Link>
          )}
          <h1 className="pdp__title">{product.name}</h1>
          {product.shortDescription && <p className="pdp__lead">{product.shortDescription}</p>}

          <div className="pdp__pricebox">
            {hasDiscount && (
              <span className="pdp__was">
                {formatBRL(listPrice)}
                <em>
                  −
                  {Math.round(((listPrice - price) / listPrice) * 100)}%
                </em>
              </span>
            )}
            <span className="pdp__price">{formatBRL(price)}</span>
            {settings.pix_discount_percent > 0 && pix > 0 && (
              <span className="pdp__pix">
                {formatBRL(pix)} no PIX ({settings.pix_discount_percent}% de desconto)
              </span>
            )}
            {price > 0 && (
              <span className="pdp__inst">
                {inst.count}x de {formatBRL(inst.valueCents)}
                {inst.interestFree ? " sem juros" : ""} · ou boleto
              </span>
            )}

            <div className="pdp__flags">
              {product.condicao === "usado" && <span className="pdp__flag">Usado — estado de conservação informado</span>}
              {product.condicao === "seminovo" && <span className="pdp__flag">Seminovo revisado</span>}
              {(!product.condicao || product.condicao === "novo") && <span className="pdp__flag">Novo</span>}
              {product.ageRestricted && <span className="pdp__flag">18+ — compra restrita</span>}
              <span className={`pdp__flag ${out ? "is-out" : "is-ok"}`}>
                {out ? "Sem estoque" : `${product.available} unidades disponíveis`}
              </span>
              {first && <span className="pdp__flag">SKU {first.sku}</span>}
            </div>

            {(product.condicao === "usado" || product.condicao === "seminovo" || product.estado_conservacao || product.itens_inclusos || product.garantia_dias != null) && (
              <section className="pdp__specs" aria-label="Condição e procedência">
                <h2 className="pdp__specs-title">Condição e procedência</h2>
                <dl className="spec-list">
                  <div className="spec-list__row"><dt>Condição</dt><dd>{product.condicao === "usado" ? "Usado" : product.condicao === "seminovo" ? "Seminovo revisado" : "Novo"}</dd></div>
                  {product.estado_conservacao ? <div className="spec-list__row"><dt>Estado de conservação</dt><dd>{product.estado_conservacao}</dd></div> : null}
                  {product.itens_inclusos ? <div className="spec-list__row"><dt>Acessórios incluídos</dt><dd>{product.itens_inclusos}</dd></div> : null}
                  {product.garantia_dias != null ? <div className="spec-list__row"><dt>Garantia</dt><dd>{product.garantia_dias} dia(s)</dd></div> : null}
                </dl>
              </section>
            )}

            {first ? (
              <div className="pdp__buy" id="comprar">
                <AddToCart product={product} settings={settings} />
              </div>
            ) : (
              <p className="pdp__nostock" id="comprar">
                Sem variações cadastradas para este item.
              </p>
            )}
          </div>

          {waHref ? (
            <a href={waHref} target="_blank" rel="noopener noreferrer" className="pdp__wa">
              <MessageCircle size={18} aria-hidden="true" /> Tirar dúvida sobre este produto
            </a>
          ) : null}

          <div className="pdp__perks">
            <div>
              <ShieldCheck size={18} />
              <span>Compra protegida</span>
            </div>
            <div>
              <Truck size={18} />
              <span>Envio para todo o Brasil</span>
            </div>
            <div>
              <Zap size={18} />
              <span>PIX −{settings.pix_discount_percent}%</span>
            </div>
          </div>

          {first && (
            <ShippingQuote
              variantId={first.id}
              subtotalCents={price}
              weightGrams={first.weightGrams}
              freeShippingFrom={settings.free_shipping_from_cents}
            />
          )}

          {specs.length > 0 && (
            <section className="pdp__specs">
              <h2 className="pdp__specs-title">Ficha técnica</h2>
              <dl className="spec-list">
                {specs.map((spec) => (
                  <div key={spec.id} className="spec-list__row">
                    <dt>{spec.label}</dt>
                    <dd>{spec.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          {product.description && (
            <section className="pdp__desc">
              <h2 className="pdp__specs-title">Descrição</h2>
              <p>{product.description}</p>
            </section>
          )}
        </div>
      </div>

      <section className="pdp__specs" aria-label="Avaliações de clientes">
        <h2 className="pdp__specs-title">Avaliações de clientes</h2>
        {reviewsData.count > 0 ? (
          <>
            <p className="pdp__rating">
              {"★".repeat(Math.round(reviewsData.average))}{"☆".repeat(5 - Math.round(reviewsData.average))}{" "}
              {reviewsData.average.toFixed(1).replace(".", ",")} de 5 · {reviewsData.count} {reviewsData.count === 1 ? "avaliação" : "avaliações"}
            </p>
            <ul className="pdp__reviews">
              {reviewsData.reviews.map((r) => (
                <li key={r.id} className="pdp__review">
                  <p className="pdp__review-head">
                    <span aria-hidden="true">{"★".repeat(r.rating)}{"☆".repeat(5 - r.rating)}</span>{" "}
                    <strong>{r.customerName}</strong>
                    {r.title ? <> — {r.title}</> : null}
                  </p>
                  <p className="pdp__review-body">{r.body}</p>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="pdp__lead">Nenhuma avaliação aprovada ainda. Quem comprou e recebeu este item pode avaliar abaixo — a avaliação passa por moderação antes de aparecer.</p>
        )}
        <ReviewForm slug={slug} />
      </section>

      <section className="pdp__specs" aria-label="Perguntas e respostas">
        <h2 className="pdp__specs-title">Perguntas e respostas</h2>
        {questionsData.count > 0 ? (
          <ul className="pdp__reviews">
            {questionsData.questions.map((q) => (
              <li key={q.id} className="pdp__review">
                <p className="pdp__review-head">
                  <strong>{q.customerName}</strong>{" "}
                  <span>· {new Date(q.createdAt).toLocaleDateString("pt-BR")}</span>
                </p>
                <p className="pdp__review-body">{q.question}</p>
                {q.answer ? (
                  <p className="pdp__review-body pdp__answer">
                    <strong>Resposta da loja:</strong> {q.answer}
                  </p>
                ) : (
                  <p className="pdp__lead">Aguardando resposta da loja.</p>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="pdp__lead">Nenhuma pergunta aprovada ainda. Pergunte abaixo — a equipe responde após a moderação.</p>
        )}
        <QuestionForm slug={slug} />
      </section>

      {product.related && product.related.length > 0 && (
        <section className="block">
          <div className="sec-head">
            <div>
              <span className="sec-kicker">Da mesma categoria</span>
              <h2 className="sec-title">Produtos relacionados</h2>
            </div>
          </div>
          <ul className="product-grid">
            {product.related.map((rel) => (
              <ProductCard key={rel.id} product={rel} settings={settings} />
            ))}
          </ul>
        </section>
      )}

      {product.compatible && product.compatible.length > 0 && (
        <section className="block">
          <div className="sec-head">
            <div>
              <span className="sec-kicker">Compatibilidade</span>
              <h2 className="sec-title">Produtos compatíveis</h2>
            </div>
          </div>
          <ul className="product-grid">
            {product.compatible.map((rel) => (
              <ProductCard key={rel.id} product={rel} settings={settings} />
            ))}
          </ul>
        </section>
      )}

      <SiteFooter settings={settings} />
    </main>
  );
}
