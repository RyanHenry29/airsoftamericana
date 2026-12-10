// language: TSX, file: apps/store/src/app/termos/page.tsx, target: Next.js App Router
// Termos: casco padrão da loja (header com departamentos + rodapé) e regras
// comerciais lidas das configurações do backend — nunca valor fixo no texto.
import type { Metadata } from "next";
import Link from "next/link";
import { Header } from "../components/Header";
import { SiteFooter } from "../components/SiteFooter";
import { formatBRL, loadHome, type CommercialSettings } from "../lib/store";

export const metadata: Metadata = {
  title: "Termos de Uso e Compra",
  description: "Regras de compra, pagamento, envio, troca e devolução da Airsoft Americana (CDC).",
  keywords: ["termos de uso", "termos de compra", "troca e devolução", "direito de arrependimento"],
  alternates: { canonical: "/termos" },
};

// Página pública da vitrine: revalidação de 60 s (Data Cache). O SSR
// não lê cookie nenhum — sessão, carrinho e conta são resolvidos no
// cliente — então a rota serve do cache sem perder estado de ninguém.
export const revalidate = 60;

function buildSections(s: CommercialSettings) {
  const pix = s.pix_discount_percent ?? 0;
  const inst = s.installments ?? 1;
  const interestFree = s.installment_interest_free !== false;
  const carriers = s.shipping_carriers.filter(Boolean).join(", ");
  const free = s.free_shipping_from_cents;

  return [
    {
      h: "Quem pode comprar",
      p: [
        "Réplicas de airsoft e itens com restrição 18+ são vendidos apenas para maiores de 18 anos, com verificação no checkout e na entrega.",
        "É responsabilidade do cliente conhecer as normas locais de porte e uso.",
      ],
    },
    {
      h: "Preços e pagamento",
      p: [
        pix > 0
          ? `PIX com ${pix}% de desconto aplicado no fechamento do pedido.`
          : "Pagamento por PIX ao fechamento do pedido.",
        inst > 1
          ? `Cartão em até ${inst}x${interestFree ? " sem juros" : ""}; boleto disponível.`
          : "Cartão e boleto bancário disponíveis.",
        "O preço exibido no checkout é o preço final do produto; frete é calculado por CEP à parte.",
      ],
    },
  {
    h: "Envio",
    p: [
      carriers
        ? `Envio para todo o Brasil via ${carriers}, conforme as modalidades disponíveis no checkout.`
        : "O frete é calculado por CEP no carrinho e no checkout.",
      free > 0
        ? `Frete grátis pode ser aplicado acima de ${formatBRL(free)}, conforme a modalidade e o destino.`
        : "As condições de frete grátis, quando disponíveis, aparecem no carrinho e no checkout.",
      "Prazos são estimativas calculadas por CEP; eventos de fiscalização podem atrasar a entrega.",
      "Em caso de extravio: reenvio do pedido ou reembolso integral, conforme a escolha do cliente.",
    ],
  },
  {
    h: "Trocas, devolução e arrependimento",
    p: [
      "Direito de arrependimento em até 7 dias corridos do recebimento (art. 49, CDC) — devolução sem custo.",
      "Produto com defeito: troca ou reparo conforme art. 18 do CDC, além da garantia legal de 90 dias.",
      "Devolução por arrependimento exige produto sem sinais de uso, na embalagem original, com nota fiscal.",
    ],
  },
  {
    h: "Cancelamento",
    p: [
      "Você pode cancelar o pedido enquanto ele não foi despachado, direto na sua conta ou pelo atendimento.",
      "Cancelamentos confirmados são estornados pelo mesmo meio de pagamento em até 7 dias úteis.",
    ],
  },
  ];
}

export default async function TermosPage() {
  const home = await loadHome();
  const sections = buildSections(home.settings);

  return (
    <main id="conteudo" className="page-shell">
      <Header />
      <div className="mx-auto max-w-3xl px-4 md:px-8 py-16 md:py-20">
        <span className="sec-kicker">CDC · LEI 8.078/1990</span>
        <h1 className="sec-title mb-10">TERMOS DE USO E COMPRA</h1>
        <div className="flex flex-col gap-10">
          {sections.map((s) => (
            <section key={s.h}>
              <h2 className="font-display uppercase text-xl text-foreground mb-3">{s.h}</h2>
              <ul className="flex flex-col gap-2 text-sm text-muted-foreground leading-relaxed list-none">
                {s.p.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <p className="mt-14 text-sm text-muted-foreground border-t border-[var(--border)] pt-6">
          Dúvidas sobre este documento: <Link href="/atendimento" className="sec-link !text-sm">fale com a gente</Link>.
        </p>
      </div>

      <SiteFooter settings={home.settings} />
    </main>
  );
}
