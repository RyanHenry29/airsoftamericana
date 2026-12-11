import type { Metadata } from "next";
import { Header } from "../components/Header";
import { SiteFooter } from "../components/SiteFooter";
import { CheckoutStepper } from "../components/CheckoutStepper";
import { CartItems } from "./CartItems";
import { Lock, RotateCcw, Truck } from "lucide-react";
import { storeGet, type CommercialSettings } from "../lib/store";

export const metadata: Metadata = {
  title: "Carrinho de compras",
  description: "Revise os itens do seu carrinho antes de finalizar o pedido na Airsoft Americana.",
  alternates: { canonical: "/cart" },
  robots: { index: false, follow: false },
};

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export default async function CartPage() {
  const settings = await storeGet<CommercialSettings>(`${API_URL}/api/store/settings`, {
    installments: 3, installment_interest_free: true, pix_discount_percent: 7, free_shipping_from_cents: 0,
    address: { street: "", district: "", city: "Americana", state: "SP", zip: "" }, service_hours: "",
  } as CommercialSettings);
  return (
    <main className="min-h-screen bg-background text-foreground">
      <Header />

      <div className="mx-auto max-w-6xl px-5 pb-24 pt-6">
        <CheckoutStepper current="cart" />

        <div className="mb-10 flex flex-col gap-5 border-b border-border pb-8 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <span className="mb-3 block font-mono text-xs uppercase tracking-[0.24em] text-primary">
              Sua seleção
            </span>
            <h1 className="font-display text-[clamp(2.2rem,5vw,4rem)] font-black uppercase leading-[0.92] tracking-tight">
              Carrinho
            </h1>
            <p className="mt-3 max-w-xl text-sm text-muted-foreground">
              Revise itens, quantidade e frete antes de seguir para a entrega segura.
            </p>
          </div>
          <ul className="flex flex-wrap gap-x-6 gap-y-3 text-[0.72rem] font-mono uppercase tracking-[0.14em] text-muted-foreground" aria-label="Garantias da compra">
            <li className="flex items-center gap-2"><Lock size={14} className="text-primary" aria-hidden="true" />Compra segura</li>
            <li className="flex items-center gap-2"><Truck size={14} className="text-primary" aria-hidden="true" />Entrega em todo o Brasil</li>
            <li className="flex items-center gap-2"><RotateCcw size={14} className="text-primary" aria-hidden="true" />Troca em 7 dias</li>
          </ul>
        </div>

        <CartItems />
      </div>
      <SiteFooter settings={settings} />
    </main>
  );
}
