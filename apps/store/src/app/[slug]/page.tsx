// language: TSX, file: apps/store/src/app/[slug]/page.tsx, target: Next.js App Router
// PDP comercial: galeria com foto real, preço, PIX, parcelamento, frete por CEP,
// ficha técnica, produtos relacionados e breadcrumb de navegação.
import Link from "next/link";
import Image from "next/image";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChevronRight, MessageCircle, ShieldCheck, ThumbsDown, ThumbsUp, Truck, Zap } from "lucide-react";
import { Header } from "../components/Header";
import { ProductCard } from "../components/ProductCard";
import { SiteFooter } from "../components/SiteFooter";
import { Gallery } from "./Gallery";
import { CustomerAvatar } from "../components/CustomerAvatar";
import { AddToCart, BuySelectionProvider } from "./AddToCart";
import { ReviewForm } from "./ReviewForm";
import { QuestionForm } from "./QuestionForm";
import { ShippingQuote } from "./ShippingQuote";
import { effectiveVariantPrice } from "../lib/buy";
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
  const description =
    product?.shortDescription ||
    product?.description?.slice(0, 155) ||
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
      type: "website",
      title: name,
      description,
      url: `/${slug}`,
      // Sem foto no produto ainda (catálogo vazio): o card volta para a arte de marca.
      images: image ? [{ url: image, alt: name }, OG_IMAGE] : [OG_IMAGE],
      ...(product.priceCents > 0
        ? {
            otherProperties: {
              "product:price:amount": (product.priceCents / 100).toFixed(2),
              "product:price:currency": "BRL",
            },
          }
        : {}),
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
    storeGet<{ reviews: Array<{ id: string; rating: number; title: string | null; body: string; customerName: string; customerId: string; createdAt: string; recommended: boolean | null; hasPhoto: boolean; photoUrl: string | null }>; average: number; count: number }>(
      `${API_URL}/api/store/products/${encodeURIComponent(slug)}/reviews`,
      { reviews: [], average: 0, count: 0 },
    ),
    storeGet<{ questions: Array<{ id: string; question: string; answer: string | null; customerName: string; customerId: string; createdAt: string; answeredAt: string | null }>; count: number }>(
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
  // Seleção inicial compartilhada AddToCart ↔ ShippingQuote: mesma regra do
  // AddToCart (primeira ativa com estoque, senão a primeira ativa). A partir
  // daí o AddToCart publica variante/qtd reais no contexto do provider.
  const activeVariants = variants.filter((v) => v.active);
  const initialVariant = activeVariants.find((v) => v.available > 0) ?? activeVariants[0] ?? first;
  const initialSelection = initialVariant
    ? {
        variantId: initialVariant.id,
        quantity: 1,
        subtotalCents: effectiveVariantPrice(initialVariant),
        weightGrams: initialVariant.weightGrams,
      }
    : null;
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
      { "@type": "ListItem", position: product.categoryName && product.categorySlug ? 4 : 3, name: product.name },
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
      priceCurrency: "BRL",
      price: (price / 100).toFixed(2),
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
    <main id="conteudo" className="page-shell">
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
        <ChevronRight size={12} aria-hidden="true" />
        <Link href="/catalogo">Catálogo</Link>
        {product.categoryName && (
          <>
            <ChevronRight size={12} aria-hidden="true" />
            <Link href={`/catalogo?categoria=${product.categorySlug}`}>{product.categoryName}</Link>
          </>
        )}
        <ChevronRight size={12} aria-hidden="true" />
        <span aria-current="page">{product.name}</span>
      </nav>

      <div className="pdp">
        <div className="pdp__media">
          <Gallery images={product.images ?? []} name={product.name} />
        </div>

        <div className="pdp__info">
          <BuySelectionProvider initial={initialSelection}>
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

          <div className="pdp__perks" aria-label="Vantagens">
            <div>
              <ShieldCheck size={18} aria-hidden="true" />
              <span>Compra protegida</span>
            </div>
            <div>
              <Truck size={18} aria-hidden="true" />
              <span>Envio para todo o Brasil</span>
            </div>
            <div>
              <Zap size={18} aria-hidden="true" />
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
          </BuySelectionProvider>
        </div>
      </div>

      <section className="pdp__specs" aria-label="Avaliações de clientes">
        <h2 className="pdp__specs-title">Avaliações de clientes</h2>
        {reviewsData.count > 0 ? (
          <>
            <p className="pdp__rating" aria-label={`Nota média ${reviewsData.average.toFixed(1).replace(".", ",")} de 5, com ${reviewsData.count} ${reviewsData.count === 1 ? "avaliação" : "avaliações"}`}>
              <span aria-hidden="true">{"★".repeat(Math.round(reviewsData.average))}{"☆".repeat(5 - Math.round(reviewsData.average))}</span>{" "}
              <span aria-hidden="true">{reviewsData.average.toFixed(1).replace(".", ",")} de 5 · {reviewsData.count} {reviewsData.count === 1 ? "avaliação" : "avaliações"}</span>
            </p>
            <ul className="pdp__reviews" aria-label="Lista de avaliações">
              {reviewsData.reviews.map((r) => (
                <li key={r.id} className="pdp__review">
                  <p className="pdp__review-head">
                    <span className="sr-only">Nota {r.rating} de 5</span>
                    <span aria-hidden="true">{"★".repeat(r.rating)}{"☆".repeat(5 - r.rating)}</span>{" "}
                    <Link href={`/cliente/${r.customerId}`} className="pdp__author-link" aria-label={`Ver perfil de ${r.customerName}`}>
                      <CustomerAvatar customerId={r.customerId} name={r.customerName} size={22} /> <strong>{r.customerName}</strong>
                    </Link>
                    {r.title ? <> — {r.title}</> : null}
                  </p>
                  <p className="pdp__review-body">{r.body}</p>
                  {r.recommended != null && (
                    <p className="pdp__review-meta">
                      <span className={`pdp__rec-badge${r.recommended ? " is-yes" : " is-no"}`}>
                        {r.recommended ? <ThumbsUp size={12} aria-hidden="true" /> : <ThumbsDown size={12} aria-hidden="true" />}
                        {r.recommended ? "Recomenda" : "Não recomenda"}
                      </span>
                    </p>
                  )}
                  {r.hasPhoto && r.photoUrl && (
                    <a
                      href={r.photoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="pdp__review-photo-link"
                      aria-label={`Ampliar foto enviada por ${r.customerName} nesta avaliação`}
                    >
                      <Image
                        className="pdp__review-photo"
                        src={r.photoUrl}
                        alt={`Foto do produto enviada por ${r.customerName}`}
                        width={160}
                        height={120}
                        sizes="160px"
                        loading="lazy"
                        unoptimized
                      />
                    </a>
                  )}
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
          <ul className="pdp__reviews" aria-label="Lista de perguntas">
            {questionsData.questions.map((q) => (
              <li key={q.id} className="pdp__review">
                <p className="pdp__review-head">
                  <Link href={`/cliente/${q.customerId}`} className="pdp__author-link" aria-label={`Ver perfil de ${q.customerName}`}>
                    <CustomerAvatar customerId={q.customerId} name={q.customerName} size={22} /> <strong>{q.customerName}</strong>
                  </Link>{" "}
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
