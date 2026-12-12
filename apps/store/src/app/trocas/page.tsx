// language: TSX, file: apps/store/src/app/trocas/page.tsx, target: Next.js App Router
import type { Metadata } from "next";
import { Header } from "../components/Header";
import { SiteFooter } from "../components/SiteFooter";
import { API_SERVER, type CommercialSettings } from "../lib/store";

export const metadata: Metadata = {
  title: "Trocas, Devoluções e Garantias",
  description: "Política de trocas, devoluções e garantias da Airsoft Americana: arrependimento em 7 dias, garantia legal e como iniciar uma troca.",
  keywords: ["trocas e devoluções", "garantia airsoft", "arrependimento compra online", "política de troca"],
  alternates: { canonical: "/trocas" },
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

export default async function TrocasPage() {
  const settings = await getSettings();

  return (
    <main id="conteudo" className="min-h-screen bg-background text-foreground">
      <Header />
      <div className="mx-auto max-w-3xl px-4 md:px-8 py-16 md:py-20">
        <span className="sec-kicker">PÓS-VENDA</span>
        <h1 className="sec-title mb-8">TROCAS, DEVOLUÇÕES E GARANTIAS</h1>

        {!settings ? (
          <div className="border border-[var(--border)] bg-[var(--card)] p-6">
            <p className="text-sm text-muted-foreground">
              Não foi possível carregar esta página agora. Tente novamente em instantes ou fale com o nosso atendimento.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-8">
            <section>
              <h2 className="font-display uppercase text-xl text-foreground mb-3">Arrependimento — 7 dias</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Compras pela internet podem ser devolvidas em até 7 dias corridos após o recebimento, sem precisar
                justificar o motivo (art. 49 do Código de Defesa do Consumidor). O produto deve estar sem uso, com
                todos os acessórios e na embalagem original. Confirmada a devolução, o reembolso é integral,
                incluindo o valor do frete da compra, e acontece em até 7 dias úteis após recebermos o produto de
                volta — no mesmo meio de pagamento ou via Pix, conforme o caso.
              </p>
            </section>

            <section>
              <h2 className="font-display uppercase text-xl text-foreground mb-3">Defeito ou garantia</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                A garantia legal é de 30 dias para produtos não duráveis e 90 dias para produtos duráveis (art. 26 do
                CDC), contados a partir do recebimento. Quando o fabricante oferece garantia maior, vale a maior
                entre as duas — a condição aparece na página do produto. Em caso de defeito de fabricação dentro da
                garantia, o frete de devolução é por conta da loja.
              </p>
            </section>

            <section>
              <h2 className="font-display uppercase text-xl text-foreground mb-3">Seminovos e usados</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Produtos seminovos e usados são vendidos com o estado de conservação descrito na página do produto e
                têm garantia legal sobre defeitos ocultos. O arrependimento em 7 dias também vale para compras
                online desses itens.
              </p>
            </section>

            <section>
              <h2 className="font-display uppercase text-xl text-foreground mb-3">Como iniciar uma troca ou devolução</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Fale com o nosso atendimento pelos canais da página de atendimento informando o número do pedido.
                Respondemos com as instruções de envio e o endereço de devolução. Não envie o produto sem abrir a
                solicitação antes — assim o reembolso é localizado rápido pelo número do pedido.
              </p>
            </section>
          </div>
        )}
      </div>
      {settings ? <SiteFooter settings={settings} /> : null}
    </main>
  );
}
