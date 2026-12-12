// language: TSX, file: apps/store/src/app/trabalhe-conosco/page.tsx, target: Next.js App Router
import type { Metadata } from "next";
import { Header } from "../components/Header";
import { SiteFooter } from "../components/SiteFooter";
import { API_SERVER, type CommercialSettings } from "../lib/store";

export const metadata: Metadata = {
  title: "Trabalhe Conosco",
  description: "Faça parte do time da Airsoft Americana: envie seu currículo pelo e-mail de contato da loja.",
  keywords: ["trabalhe conosco", "vagas airsoft americana", "currículo"],
  alternates: { canonical: "/trabalhe-conosco" },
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

export default async function TrabalheConoscoPage() {
  const settings = await getSettings();
  const addr = settings?.address;
  const addrLine = addr?.street
    ? `${addr.street}${addr.district ? ` — ${addr.district}` : ""}${addr.city ? ` · ${addr.city}` : ""}${addr.state ? `/${addr.state}` : ""}`
    : null;

  return (
    <main id="conteudo" className="min-h-screen bg-background text-foreground">
      <Header />
      <div className="mx-auto max-w-3xl px-4 md:px-8 py-16 md:py-20">
        <span className="sec-kicker">TIME AIRSOFT AMERICANA</span>
        <h1 className="sec-title mb-8">TRABALHE CONOSCO</h1>

        {!settings ? (
          <div className="border border-[var(--border)] bg-[var(--card)] p-6">
            <p className="text-sm text-muted-foreground">
              Não foi possível carregar esta página agora. Tente novamente em instantes ou fale com o nosso atendimento.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-8">
            <section>
              <h2 className="font-display uppercase text-xl text-foreground mb-3">Faça parte do time</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Atuamos com loja física e e-commerce de airsoft e equipamentos táticos. Quando houver uma vaga aberta,
                ela será divulgada nesta página. Você pode enviar seu currículo a qualquer momento pelo e-mail abaixo —
                ele entra na nossa base para futuras oportunidades.
              </p>
            </section>

            <section>
              <h2 className="font-display uppercase text-xl text-foreground mb-3">Envie seu currículo</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {settings.email ? (
                  <>
                    Escreva para{" "}
                    <a className="underline text-link-inline" href={`mailto:${settings.email}?subject=Curr%C3%ADculo%20—%20Trabalhe%20conosco`}>
                      {settings.email}
                    </a>{" "}
                    com assunto “Currículo” e um resumo da sua experiência.
                  </>
                ) : (
                  "Use os canais da página de atendimento para falar com a gente."
                )}
              </p>
            </section>

            {(addrLine || settings.service_hours) && (
              <section>
                <h2 className="font-display uppercase text-xl text-foreground mb-3">Onde estamos</h2>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {addrLine}
                  {addrLine && settings.service_hours ? <br /> : null}
                  {settings.service_hours}
                </p>
              </section>
            )}
          </div>
        )}
      </div>
      {settings ? <SiteFooter settings={settings} /> : null}
    </main>
  );
}
