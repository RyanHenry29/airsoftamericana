// language: TSX, file: apps/store/src/app/institucional/page.tsx, target: Next.js App Router
// Página institucional: quem somos, onde ficamos, como funciona o envio e as políticas.
import Link from "next/link";
import type { Metadata } from "next";
import { Clock, MapPin, Package, ShieldCheck, Truck } from "lucide-react";
import { Header } from "../components/Header";
import { SiteFooter } from "../components/SiteFooter";
import { API_URL, storeGet, type CommercialSettings, type StoreHome } from "../lib/store";

// Página pública da vitrine: revalidação de 60 s (Data Cache). O SSR
// não lê cookie nenhum — sessão, carrinho e conta são resolvidos no
// cliente — então a rota serve do cache sem perder estado de ninguém.
export const revalidate = 60;

export const metadata: Metadata = {
  title: "Sobre a Airsoft Americana",
  description:
    "Quem é a Airsoft Americana: endereço em Americana/SP, como funciona a compra e as políticas da loja — informação da operação em um só lugar.",
  keywords: ["sobre a airsoft americana", "loja de airsoft", "quem somos", "políticas da loja"],
  alternates: { canonical: "/institucional" },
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

export default async function InstitucionalPage() {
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
  const s = home.settings;

  // Sem settings da API, os campos vêm vazios — nada de ", /" ou span vazio na tela.
  const streetLine = [s.address.street, s.address.district].filter(Boolean).join(" — ");
  const cityLine = s.address.city && s.address.state ? `${s.address.city}/${s.address.state}` : "";
  const addressLine = [streetLine, cityLine].filter(Boolean).join(", ");

  const facts = [
    { icon: MapPin, title: "Loja física", body: addressLine || "Endereço em atualização" },
    { icon: Clock, title: "Atendimento", body: s.service_hours || "Consulte a página de atendimento" },
    { icon: Truck, title: "Envio", body: s.shipping_carriers.join(" e ") || "Correios" },
    { icon: Package, title: "Frete grátis", body: s.free_shipping_from_cents > 0 ? `Acima de R$ ${(s.free_shipping_from_cents / 100).toFixed(0)}` : "Calculado por CEP" },
  ];

  return (
    <main id="conteudo" className="page-shell">
      <Header />

      <section className="inst-hero">
        <span className="sec-kicker">A loja</span>
        <h1 className="inst-hero__title">
          Airsoft Americana, {s.address.city || "Americana"}/{s.address.state || "SP"}
        </h1>
        <p className="inst-hero__lead">
          Equipamento de airsoft, tiro esportivo e loadout com o que o time de campo realmente usa.
          Catalogo atualizado, estoque conferido e entrega para todo o Brasil.
        </p>
      </section>

      <section className="block">
        <ul className="inst-facts">
          {facts.map((f) => (
            <li key={f.title}>
              <f.icon size={20} aria-hidden="true" />
              <strong>{f.title}</strong>
              <span>{f.body}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="block">
        <div className="inst-copy">
          <h2 className="sec-title">Como funciona a compra</h2>
          <ol className="steps-list">
            <li>
              <strong>Escolha no catálogo</strong>
              <span>Filtre por categoria, sistema de tiro, marca e faixa de preço.</span>
            </li>
            <li>
              <strong>Pague como preferir</strong>
              <span>
                {s.pix_discount_percent > 0 ? `PIX com ${s.pix_discount_percent}% de desconto, ` : "PIX, "}
                cartão em até {s.installments}x{s.installment_interest_free ? " sem juros" : ""} ou boleto bancário.
              </span>
            </li>
            <li>
              <strong>Acompanhe o envio</strong>
              <span>Você recebe o código de rastreio assim que o postador despacha.</span>
            </li>
            <li>
              <strong>Retire na loja</strong>
              <span>Quem mora em {s.address.city || "Americana"} pode retirar no balcão.</span>
            </li>
          </ol>
        </div>
      </section>

      <section className="block">
        <div className="inst-copy">
          <h2 className="sec-title">Políticas</h2>
          <ul className="policy-list">
            <li>
              <ShieldCheck size={18} aria-hidden="true" />
              <div>
                <strong>Idade mínima</strong>
                <span>
                  Airsoft e tiro esportivo são restritos a maiores de 18 anos. A verificação acontece no checkout.
                </span>
              </div>
            </li>
            <li>
              <Package size={18} aria-hidden="true" />
              <div>
                <strong>Trocas e devoluções</strong>
                <span>
                  7 dias corridos para desistência, com produto sem uso e embalagem original. Veja os{" "}
                  <Link href="/termos" className="text-link-inline">termos de compra</Link>.
                </span>
              </div>
            </li>
            <li>
              <Truck size={18} aria-hidden="true" />
              <div>
                <strong>Envio</strong>
                <span>
                  Entrega para todo o Brasil via {s.shipping_carriers.filter(Boolean).join(", ") || "transportadora definida no checkout"}. O frete é calculado por CEP no carrinho e no checkout.
                </span>
              </div>
            </li>
          </ul>
        </div>
      </section>

      <SiteFooter settings={s} />
    </main>
  );
}
