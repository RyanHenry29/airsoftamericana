// language: TSX, file: apps/store/src/app/faq/page.tsx, target: Next.js App Router
import type { Metadata } from "next";
import { Header } from "../components/Header";
import { SiteFooter } from "../components/SiteFooter";
import { API_SERVER, formatBRL, type CommercialSettings } from "../lib/store";

export const metadata: Metadata = {
  title: "Perguntas Frequentes",
  description: "Perguntas frequentes da Airsoft Americana: pagamento, frete, prazos, trocas, rastreio e atendimento.",
  keywords: ["perguntas frequentes", "como comprar airsoft", "frete", "pagamento pix", "rastrear pedido"],
  alternates: { canonical: "/faq" },
};

async function getSettings(): Promise<CommercialSettings | null> {
  try {
    const res = await fetch(`${API_SERVER}/api/store/settings`, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as CommercialSettings;
  } catch {
    return null;
  }
}

export default async function FaqPage() {
  const settings = await getSettings();
  const pix = settings?.pix_discount_percent ?? 0;
  const installments = Math.max(1, settings?.installments ?? 1);
  const minInstallment = settings?.min_installment_cents ?? 0;
  const freeFrom = settings?.free_shipping_from_cents ?? 0;
  const carriers = settings?.shipping_carriers?.length ? settings.shipping_carriers : null;

  const faqs: Array<{ q: string; a: string }> = settings
    ? [
        {
          q: "Como funciona o pagamento?",
          a: `Aceitamos Pix com ${pix}% de desconto e cartão em até ${installments}x${settings.installment_interest_free ? " sem juros" : ""} (parcela mínima de ${formatBRL(minInstallment)}), quando o gateway estiver habilitado. O pagamento das compras online é confirmado pelo provedor — a tela confirma assim que o pagamento cai.`,
        },
        {
          q: "O frete é calculado como?",
          a: `No carrinho e no checkout, a partir do seu CEP.${freeFrom > 0 ? ` Pedidos acima de ${formatBRL(freeFrom)} podem ter frete grátis conforme a modalidade e o destino.` : ""}${carriers ? ` Modalidades atendidas: ${carriers.join(", ")}.` : ""} Veja as condições completas na página de frete.`,
        },
        {
          q: "Qual o prazo de envio?",
          a: "Postamos em até 2 dias úteis após a confirmação do pagamento. O prazo de entrega soma o tempo da transportadora, calculado pelo CEP no checkout.",
        },
        {
          q: "Posso devolver ou trocar?",
          a: "Sim. Compras online podem ser devolvidas em até 7 dias corridos após o recebimento, com reembolso integral. As regras completas estão na página de trocas e devoluções.",
        },
        {
          q: "Como rastreio meu pedido?",
          a: "Na página de rastreamento, usando o número do pedido e o e-mail da compra. O código de rastreio da transportadora também fica no acompanhamento do pedido na sua conta.",
        },
        {
          q: "Preciso ter 18 anos para comprar?",
          a: "Sim. A venda de réplicas e armas de pressão é exclusiva para maiores de 18 anos. No checkout pedimos a confirmação de idade, e a entrega pode exigir documento.",
        },
        {
          q: "Como falo com a loja?",
          a: `Pelo WhatsApp flutuante, pelo e-mail ${settings.email || ""}${settings.service_hours ? ` ou na página de atendimento (${settings.service_hours})` : " ou pela página de atendimento"}.`,
        },
      ]
    : [];

  return (
    <main id="conteudo" className="min-h-screen bg-background text-foreground">
      <Header />
      <div className="mx-auto max-w-3xl px-4 md:px-8 py-16 md:py-20">
        <span className="sec-kicker">AJUDA</span>
        <h1 className="sec-title mb-8">PERGUNTAS FREQUENTES</h1>

        {!settings ? (
          <div className="border border-[var(--border)] bg-[var(--card)] p-6">
            <p className="text-sm text-muted-foreground">
              Não foi possível carregar as respostas agora. Tente novamente em instantes ou consulte o atendimento.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {faqs.map((item) => (
              <details key={item.q} className="border border-[var(--border)] bg-[var(--card)] p-4">
                <summary className="font-display uppercase text-base text-foreground cursor-pointer py-3">{item.q}</summary>
                <p className="text-sm text-muted-foreground leading-relaxed mt-3">{item.a}</p>
              </details>
            ))}
          </div>
        )}
      </div>
      {settings ? <SiteFooter settings={settings} /> : null}
    </main>
  );
}
