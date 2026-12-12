// language: TSX, file: apps/store/src/app/cliente/[id]/page.tsx, target: Next.js App Router
// Perfil público do cliente: foto, nome, antiguidade, total de avaliações e
// as avaliações públicas (as mesmas da PDP), mais as perguntas aprovadas que
// o cliente fez. Compras NÃO são públicas — o perfil mostra estatísticas,
// nunca a lista do que a pessoa comprou.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Header } from "../../components/Header";
import { SiteFooter } from "../../components/SiteFooter";
import { CustomerAvatar } from "../../components/CustomerAvatar";
import { API_URL, storeGet, type StoreHome } from "../../lib/store";

export const revalidate = 60;

type PublicProfile = {
  id: string;
  firstName: string;
  memberSince: string;
  reviewCount: number;
  questionCount: number;
  reviews: Array<{
    id: string;
    rating: number;
    title: string | null;
    body: string;
    createdAt: string;
    productName: string;
    productSlug: string;
  }>;
  questions: Array<{
    id: string;
    question: string;
    answer: string | null;
    createdAt: string;
    productName: string;
    productSlug: string;
  }>;
};

async function loadProfile(id: string): Promise<PublicProfile | null> {
  return storeGet<PublicProfile>(`${API_URL}/api/store/customers/${id}/profile`, null as never);
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const profile = await loadProfile(id);
  return {
    title: profile ? `Perfil de ${profile.firstName}` : "Perfil do cliente",
    description: profile
      ? `${profile.firstName} na Airsoft Americana: ${profile.reviewCount} ${profile.reviewCount === 1 ? "avaliação pública" : "avaliações públicas"} de compras verificadas.`
      : "Perfil público de cliente da Airsoft Americana.",
    robots: { index: false, follow: false },
  };
}

const EMPTY_HOME: StoreHome = {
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
};

export default async function ClienteProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [profile, home] = await Promise.all([
    loadProfile(id),
    storeGet<StoreHome>(`${API_URL}/api/store/home`, EMPTY_HOME),
  ]);

  if (!profile) notFound();

  const since = new Date(profile.memberSince);
  const sinceLabel = Number.isNaN(since.getTime())
    ? "—"
    : since.toLocaleDateString("pt-BR", { month: "short", year: "numeric" });

  return (
    <main id="conteudo" className="page-shell">
      <Header />

      <section className="track" aria-labelledby="profile-title">
        <span className="sec-kicker">Perfil do cliente</span>
        <div className="customer-profile__head">
          <CustomerAvatar customerId={profile.id} name={profile.firstName} size={72} />
          <div>
            <h1 id="profile-title" className="inst-hero__title" style={{ fontSize: "clamp(1.6rem, 4vw, 2.4rem)" }}>
              {profile.firstName}
            </h1>
            <p className="inst-hero__lead">
              Cliente desde {sinceLabel} · {profile.reviewCount}{" "}
              {profile.reviewCount === 1 ? "avaliação pública" : "avaliações públicas"}
              {profile.questionCount > 0 ? (
                <>
                  {" "}· {profile.questionCount} {profile.questionCount === 1 ? "pergunta" : "perguntas"}
                </>
              ) : null}
            </p>
          </div>
        </div>

        {profile.reviews.length > 0 ? (
          <>
            <ul className="pdp__reviews" aria-label="Avaliações públicas deste cliente">
              {profile.reviews.map((r) => (
                <li key={r.id} className="pdp__review">
                  <p className="pdp__review-head">
                    <span className="sr-only">Nota {r.rating} de 5</span>
                    <span aria-hidden="true">{"★".repeat(r.rating)}{"☆".repeat(5 - r.rating)}</span>{" "}
                    <Link href={`/${r.productSlug}`} className="pdp__author-link">
                      <strong>{r.productName}</strong>
                    </Link>
                    {r.title ? <> — {r.title}</> : null}
                  </p>
                  <p className="pdp__review-body">{r.body}</p>
                  <p className="pdp__lead" style={{ fontSize: "0.8rem" }}>
                    {new Date(r.createdAt).toLocaleDateString("pt-BR")}
                  </p>
                </li>
              ))}
            </ul>
            {profile.reviewCount > profile.reviews.length ? (
              <p className="pdp__lead" style={{ fontSize: "0.8rem" }}>
                Mostrando as 20 mais recentes de {profile.reviewCount} avaliações.
              </p>
            ) : null}
          </>
        ) : (
          <p className="inst-hero__lead">Este cliente ainda não tem avaliações públicas.</p>
        )}

        <h2 className="pdp__specs-title" id="perguntas-feitas">Perguntas feitas</h2>
        {profile.questions.length > 0 ? (
          <>
            <ul className="pdp__reviews" aria-label="Perguntas públicas deste cliente">
              {profile.questions.map((q) => (
                <li key={q.id} className="pdp__review">
                  <p className="pdp__review-head">
                    <Link href={`/${q.productSlug}`} className="pdp__author-link">
                      <strong>{q.productName}</strong>
                    </Link>
                  </p>
                  <p className="pdp__review-body">{q.question}</p>
                  {q.answer ? (
                    <p className="pdp__review-body pdp__answer">
                      <strong>Resposta da loja:</strong> {q.answer}
                    </p>
                  ) : null}
                  <p className="pdp__lead" style={{ fontSize: "0.8rem" }}>
                    {new Date(q.createdAt).toLocaleDateString("pt-BR")}
                  </p>
                </li>
              ))}
            </ul>
            {profile.questionCount > profile.questions.length ? (
              <p className="pdp__lead" style={{ fontSize: "0.8rem" }}>
                Mostrando as 20 mais recentes de {profile.questionCount} perguntas.
              </p>
            ) : null}
          </>
        ) : (
          <p className="inst-hero__lead">Este cliente ainda não fez perguntas públicas.</p>
        )}
      </section>

      <SiteFooter settings={home.settings} />
    </main>
  );
}
