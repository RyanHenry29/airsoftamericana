// language: TSX, file: apps/store/src/app/layout.tsx, target: Next.js App Router
// Metadados completos + JSON-LD Organization/WebSite — corrige os furos que o GM TÁTICO tem
// (sem og, sem twitter:card, sem JSON-LD de marca, meta description com entity quebrado).
import "./globals.css";
import "./css/layout.css";
import "./css/home.css";
import "./css/catalog.css";
import "./css/pdp.css";
import "./css/pages.css";
import "./css/responsive.css"; // por último: vence layout/home/catalog/pdp/pages
import "./css/theme-light.css"; // camada do tema claro: por cima de todas
import type { Metadata } from "next";
import { Barlow_Condensed, IBM_Plex_Mono, Source_Sans_3 } from "next/font/google";
import { cache } from "react";
import { AutoLayout } from "./components/AutoLayout";
import { COOKIE_CONSENT_KEY, COOKIE_DISMISSED_CLASS } from "./lib/cookie-consent";
import { CookieConsent } from "./components/CookieConsent";
import { WhatsAppFloat } from "./components/WhatsAppFloat";
import { ThemeSync } from "./components/ThemeSync";
import { WebVitals } from "./components/WebVitals";
import { API_URL, formatBRL, storeGet } from "./lib/store";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://airsoftamericana.vercel.app";

const display = Barlow_Condensed({
  subsets: ["latin"],
  weight: ["600", "700", "800"],
  variable: "--font-display",
  display: "swap",
});

const body = Source_Sans_3({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-body",
  display: "swap",
});

const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  // 500 não é usado em nenhum componente nem em CSS: fora da lista para não
  // pagar mais um woff2 no caminho crítico.
  weight: ["400", "600"],
  variable: "--font-mono",
  display: "swap",
  // A mono só aparece em rótulos pequenos (badge do carrinho, selos, kickers):
  // não disputa banda com as fontes do LCP.
  preload: false,
});

// cache() do React: generateMetadata e o JSON-LD do layout precisam das
// mesmas condições comerciais — sem o memo, a página fazia DUAS idas à API
// (uma em cada chamada) e o head atrasava o documento inteiro.
const fetchSettings = cache(async () => {
  // Mesmo canal com retry do storeGet: as condições do title/description não
  // podem sumir do head por um 500 transitório.
  return storeGet<{
    pix_discount_percent?: number;
    installments?: number;
    installment_interest_free?: boolean;
    free_shipping_from_cents?: number;
    address?: { street?: string; district?: string; city?: string; state?: string; zip?: string };
    service_hours?: string;
    email?: string;
    whatsapp?: string;
    social?: { whatsapp?: string };
  } | null>(`${API_URL}/api/store/settings`, null);
});

export async function generateMetadata() {
  const s = await fetchSettings();
  const pix = s?.pix_discount_percent ?? 0;
  const inst = s?.installments ?? 1;
  const free = s?.free_shipping_from_cents ?? 0;
  const pixBit = pix > 0 ? `PIX −${pix}% à vista, ` : "";
  const shipBit = free > 0 ? `frete grátis acima de ${formatBRL(free)}, ` : "";
  const instBit = inst > 1 ? `${inst}x sem juros, ` : "";
  const baseDesc = `Réplicas de airsoft, carabinas de pressão, upgrades, loadout e equipamentos táticos. Loja física em Americana/SP. ${pixBit}${shipBit}${instBit}envio para todo o Brasil.`.replace(/, $/, ". ");
  return {
    metadataBase: new URL(SITE_URL),
    title: {
      default: "Airsoft Americana",
      template: "%s | Airsoft Americana",
    },
    description: baseDesc,
    keywords: [
      "airsoft",
      "réplica airsoft",
      "AEG",
      "GBBR",
      "tiro esportivo",
      "carabina de pressão",
      "equipamento tático",
      "loadout",
      "loja de airsoft",
      "armas de airsoft",
      "equipamentos de airsoft",
    ],
    alternates: { canonical: "/" },
    openGraph: {
      type: "website",
      locale: "pt_BR",
      url: SITE_URL,
      siteName: "Airsoft Americana",
      title: "Airsoft Americana",
      description: `Airsoft, tiro esportivo e equipamentos táticos. ${pixBit}${inst}x sem juros e envio nacional.`,
      // og:image / og:image:alt vêm da convenção app/opengraph-image.tsx (1200×630),
      // não do logo quadrado do site antigo.
    },
    twitter: {
      card: "summary_large_image",
      title: "Airsoft Americana",
      description: `Airsoft, tiro esportivo e equipamentos táticos. ${pixBit}envio nacional.`,
    },
    robots: { index: true, follow: true },
  };
}

const orgJsonLd = async () => {
  const s = await fetchSettings();
  const addr = s?.address;
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "Airsoft Americana",
    url: SITE_URL,
    logo: `${SITE_URL}/logo.png`,
    address: {
      "@type": "PostalAddress",
      streetAddress: addr?.street ?? "Rua Celinda Antônia Quaino Santa Rosa, 157, Jardim Luciane",
      addressLocality: addr?.city ?? "Americana",
      addressRegion: addr?.state ?? "SP",
      postalCode: addr?.zip ?? "13477-225",
      addressCountry: "BR",
    },
    ...(s?.service_hours ? { openingHours: s.service_hours } : null),
    ...(s?.email ? { email: s.email } : null),
  };
};

const siteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: "Airsoft Americana",
  url: SITE_URL,
  potentialAction: {
    "@type": "SearchAction",
    target: `${SITE_URL}/catalogo?q={search_term_string}`,
    "query-input": "required name=search_term_string",
  },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const org = await orgJsonLd();
  const settings = await fetchSettings();
  const localBusinessJsonLd = settings?.address?.city
    ? {
        "@context": "https://schema.org",
        "@type": "Store",
        name: "Airsoft Americana",
        url: SITE_URL,
        telephone: settings.whatsapp || undefined,
        address: {
          "@type": "PostalAddress",
          streetAddress: [settings.address.street, settings.address.district].filter(Boolean).join(" — "),
          addressLocality: settings.address.city,
          addressRegion: settings.address.state,
          postalCode: settings.address.zip,
          addressCountry: "BR",
        },
        ...(settings.service_hours ? { openingHours: settings.service_hours } : {}),
      }
    : null;
  const waNumber = (settings?.social?.whatsapp || settings?.whatsapp || "").replace(/\D/g, "");
  // Topbar do Header: o layout já busca settings (cacheado, sem custo extra);
  // o texto pronto vai num script inline para o Header NÃO refazer o mesmo
  // fetch no cliente a cada montagem. Mesma montagem de partes do efeito que
  // vivia no Header — o default sem settings continua idêntico.
  const topbarParts: string[] = ["Entrega para todo o Brasil"];
  if ((settings?.free_shipping_from_cents ?? 0) > 0) {
    topbarParts.push(`Frete grátis acima de ${formatBRL(settings!.free_shipping_from_cents!)}`);
  }
  if ((settings?.pix_discount_percent ?? 0) > 0) {
    topbarParts.push(`${settings!.pix_discount_percent}% OFF no PIX`);
  }
  if ((settings?.installments ?? 1) > 1) {
    topbarParts.push(`até ${settings!.installments}x${settings!.installment_interest_free ? " sem juros" : ""}`);
  }
  const topbarData = {
    benefits: topbarParts.join(" · "),
    place: settings?.address?.city
      ? `Loja física · ${settings.address.city}${settings.address.state ? `/${settings.address.state}` : ""}`
      : null,
  };
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <body
        className={`${display.variable} ${body.variable} ${mono.variable} bg-background font-sans antialiased`}
      >
        <a id="skip-to-content" className="skip-link" href="#conteudo">
          Pular para o conteúdo
        </a>
        <style
          dangerouslySetInnerHTML={{
            __html: `.skip-link{position:absolute;left:-9999px;top:auto;width:1px;height:1px;overflow:hidden;z-index:10000}.skip-link:focus,.skip-link:focus-visible{position:fixed;left:12px;top:12px;width:auto;height:auto;overflow:visible;padding:10px 14px;background:var(--background,#111);color:var(--foreground,#fff);border:2px solid var(--foreground,#fff);border-radius:4px;font:600 14px/1.2 system-ui,sans-serif;text-decoration:none;white-space:nowrap;outline:2px solid transparent;outline-offset:2px}`,
          }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){var a=document.getElementById("skip-to-content");if(!a)return;function ensure(){var t=document.getElementById("conteudo");if(!t){t=document.querySelector("main");if(t&&!t.id){t.id="conteudo";}}if(t&&t.getAttribute("tabindex")==null){t.setAttribute("tabindex","-1");}}a.addEventListener("focus",ensure);a.addEventListener("click",ensure);})();`,
          }}
        />
        {/* Primeira coisa do body: quem já registrou a escolha não vê o aviso
            de cookies nem um frame de flash — a classe esconde o banner antes
            da primeira pintura, sem depender da hidratação. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem("aa-theme");if(t==="light"||t==="dark"){document.documentElement.dataset.theme=t}}catch(e){}try{var v=localStorage.getItem("${COOKIE_CONSENT_KEY}");if(v==="accepted"||v==="rejected"){document.documentElement.classList.add("${COOKIE_DISMISSED_CLASS}")}}catch(e){}`,
          }}
        />
        {/* Dados da topbar já calculados no servidor (settings em cache acima):
            o Header lê daqui no mount em vez de refazer GET settings no cliente. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `window.__aaTopbar=${JSON.stringify(topbarData).replace(/</g, "\\u003c")}`,
          }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(org).replace(/</g, "\\u003c") }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(siteJsonLd).replace(/</g, "\\u003c") }}
        />
        {localBusinessJsonLd && (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: JSON.stringify(localBusinessJsonLd).replace(/</g, "\\u003c") }}
          />
        )}
        <WebVitals />
        <AutoLayout />
        <ThemeSync />
        {children}
        <WhatsAppFloat number={waNumber} />
        <CookieConsent />
      </body>
    </html>
  );
}
