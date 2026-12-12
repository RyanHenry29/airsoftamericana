// language: TSX, file: apps/store/src/app/como-comprar/page.tsx, target: Next.js App Router
import type { Metadata } from "next";
import { Header } from "../components/Header";
import { SiteFooter } from "../components/SiteFooter";
import { API_SERVER, formatBRL, type CommercialSettings } from "../lib/store";

export const metadata: Metadata = {
  title: "Como Comprar",
  description: "Passo a passo para comprar na Airsoft Americana: catálogo, carrinho, frete por CEP, pagamento e rastreamento do pedido.",
  keywords: ["como comprar airsoft", "finalizar compra", "pagamento pix", "rastrear pedido"],
  alternates: { canonical: "/como-comprar" },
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

export default async function ComoComprarPage() {
  const settings = await getSettings();
  const free = settings?.free_shipping_from_cents ?? 0;
  const pixPct = settings?.pix_discount_percent ?? 0;
  const installments = settings?.installments ?? 1;

  return (
    <main id="conteudo" className="min-h-screen bg-background text-foreground">
      <Header />
      <div className="mx-auto max-w-3xl px-4 md:px-8 py-16 md:py-20">
        <span className="sec-kicker">PASSO A PASSO</span>
        <h1 className="sec-title mb-8">COMO COMPRAR</h1>

        {!settings ? (
          <div className="border border-[var(--border)] bg-[var(--card)] p-6">
            <p className="text-sm text-muted-foreground">
              Não foi possível carregar esta página agora. Tente novamente em instantes ou fale com o nosso atendimento.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-8">
            <section>
              <h2 className="font-display uppercase text-xl text-foreground mb-3">1. Escolha no catálogo</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Navegue pelas categorias, filtre por marca, preço, condição e disponibilidade, ou use a busca por nome e SKU.
                Cada produto mostra preço, valor no PIX, parcelamento, disponibilidade real e o selo 18+ quando o item é restrito.
              </p>
            </section>

            <section>
              <h2 className="font-display uppercase text-xl text-foreground mb-3">2. Monte o carrinho</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Ajuste as quantidades conforme o estoque, aplique o cupom se tiver um e calcule o frete pelo CEP ainda no carrinho.
                {free > 0 ? ` Pedidos acima de ${formatBRL(free)} têm frete grátis nas modalidades elegíveis — a barra do carrinho mostra quanto falta.` : ""}
              </p>
            </section>

            <section>
              <h2 className="font-display uppercase text-xl text-foreground mb-3">3. Endereço e entrega</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Informe o CEP para preencher o endereço e ver as opções de entrega com valor e prazo (incluindo o prazo de postagem).
                Há também a opção de retirar na loja física, quando exibida no checkout.
              </p>
            </section>

            <section>
              <h2 className="font-display uppercase text-xl text-foreground mb-3">4. Pagamento</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Pague no PIX{pixPct > 0 ? ` com ${pixPct}% de desconto` : ""}, no cartão em até {installments}x{settings.installment_interest_free ? " sem juros" : ""} ou no boleto.
                Preço, desconto, frete e total são recalculados no servidor — o valor final é o confirmado no resumo do pedido.
                Em itens com restrição etária, é preciso informar a data de nascimento e confirmar que você tem 18 anos ou mais.
              </p>
            </section>

            <section>
              <h2 className="font-display uppercase text-xl text-foreground mb-3">5. Acompanhe o pedido</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Você recebe e-mail a cada mudança importante do pedido (recebido, pagamento aprovado, enviado, entregue).
                O acompanhamento completo fica em Minha conta → Pedidos e na página de rastreamento, com o número do pedido + e-mail.
              </p>
            </section>
          </div>
        )}
      </div>
      {settings ? <SiteFooter settings={settings} /> : null}
    </main>
  );
}
