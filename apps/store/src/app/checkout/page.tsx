import type { Metadata } from "next";
import { Header } from "../components/Header";
import { SiteFooter } from "../components/SiteFooter";
import { CheckoutStepper } from "../components/CheckoutStepper";
import { CheckoutForm } from "./CheckoutForm";
import { Lock, ShieldCheck, Truck } from "lucide-react";
import { API_URL, storeGet, type CommercialSettings } from "../lib/store";

export const metadata: Metadata = {
  title: "Finalizar compra",
  description: "Confira seus dados e siga para o pagamento - última etapa do pedido na Airsoft Americana.",
  alternates: { canonical: "/checkout" },
  robots: { index: false, follow: false },
};

export default async function CheckoutPage() {
  const settings = await storeGet<CommercialSettings>(`${API_URL}/api/store/settings`, {
    installments: 3, installment_interest_free: true, pix_discount_percent: 7, free_shipping_from_cents: 0,
    address: { street: "", district: "", city: "Americana", state: "SP", zip: "" }, service_hours: "",
  } as CommercialSettings);
  return (
    <main id="conteudo" className="min-h-screen bg-background text-foreground">
      <Header />

      <div className="mx-auto max-w-6xl px-5 pb-24 pt-6">
        <CheckoutStepper current="checkout" />

        <div className="mb-10 flex flex-col gap-5 border-b border-border pb-8 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <span className="mb-3 block font-mono text-xs uppercase tracking-[0.24em] text-primary">
              Entrega e pagamento
            </span>
            <h1 className="font-display text-[clamp(2.2rem,5vw,4rem)] font-black uppercase leading-[0.92] tracking-tight">
              Finalizar compra
            </h1>
            <p className="mt-3 max-w-xl text-sm text-muted-foreground">
              Seus dados ficam protegidos. Confira o endereço, escolha a entrega e confirme o pagamento.
            </p>
          </div>
          <ul className="flex flex-wrap gap-x-6 gap-y-3 text-[0.72rem] font-mono uppercase tracking-[0.14em] text-muted-foreground" aria-label="Garantias da compra">
            <li className="flex items-center gap-2"><Lock size={14} className="text-primary" aria-hidden="true" />Dados protegidos</li>
            <li className="flex items-center gap-2"><ShieldCheck size={14} className="text-primary" aria-hidden="true" />Compra confirmada pelo servidor</li>
            <li className="flex items-center gap-2"><Truck size={14} className="text-primary" aria-hidden="true" />Rastreio na sua conta</li>
          </ul>
        </div>

        <CheckoutForm />
      </div>
      <SiteFooter settings={settings} />
      {/* Espaço para a stickybar fixa do mobile (≤900px) não cobrir o rodapé;
          inclui a safe-area do iPhone. Sem altura no desktop. */}
      <div aria-hidden="true" className="max-[900px]:h-[calc(4.75rem+env(safe-area-inset-bottom,0px))]" />
    </main>
  );
}
