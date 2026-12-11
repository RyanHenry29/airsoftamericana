// language: TSX, file: apps/store/src/app/rastreamento/page.tsx, target: Next.js App Router
// Página de rastreamento de pedido.
import type { Metadata } from "next";
import { Header } from "../components/Header";
import { SiteFooter } from "../components/SiteFooter";
import { TrackForm } from "./TrackForm";
import { API_URL, EMPTY_SETTINGS, storeGet, type CommercialSettings, type StoreHome } from "../lib/store";

// Página pública da vitrine: revalidação de 60 s (Data Cache). O SSR
// não lê cookie nenhum — sessão, carrinho e conta são resolvidos no
// cliente — então a rota serve do cache sem perder estado de ninguém.
export const revalidate = 60;

export const metadata: Metadata = {
  title: "Rastreamento de pedido",
  description:
    "Informe o número do pedido e o e-mail usado na compra: o status e o código de rastreio da sua encomenda aparecem na hora.",
  keywords: ["rastreamento de pedido", "rastreio", "status do pedido", "rastrear encomenda"],
  alternates: { canonical: "/rastreamento" },
};

{/* EMPTY_SETTINGS canônico: lib/store (fallback único da vitrine). */}

export default async function RastreamentoPage() {
  const home = await storeGet<StoreHome>(`${API_URL}/api/store/home`, {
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
  });

  return (
    <main className="page-shell">
      <Header />

      <section className="track">
        <span className="sec-kicker">Acompanhar pedido</span>
        {/* Split após "Rastr": o cluster "Re" em Barlow Condensed 800 some na pintura do Chrome (confirmado em prod). */}
        <h1 className="inst-hero__title">Rastr<span>eamento</span></h1>
        <p className="inst-hero__lead">
          Informe o número do pedido e o e-mail usado na compra. O status e o código de rastreio aparecem na hora.
        </p>
        <TrackForm />
      </section>

      <SiteFooter settings={home.settings} />
    </main>
  );
}
