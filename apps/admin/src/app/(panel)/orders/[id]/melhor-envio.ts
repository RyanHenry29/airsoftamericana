// language: TS, file: apps/admin/src/app/(panel)/orders/[id]/melhor-envio.ts, target: Next.js admin
// Regras puras da seção "Etiqueta Melhor Envio" do detalhe do pedido —
// espelham o contrato de apps/api/src/routes/melhor-envio-admin.ts sem
// depender do pacote shared. A API recusa compra fora destes estados e com
// expedição já registrada; a tela usa as mesmas regras para não oferecer
// botão que só vai tomar 409.

export const ME_PROVIDER = "melhor_envio";

/** Estados em que a API aceita comprar etiqueta (buy revalida no servidor). */
export const ME_BUYABLE_STATUSES = ["pagamento_aprovado", "separacao", "preparando_envio"] as const;

export type MeQuoteOption = {
  id: number;
  name: string;
  company: string | null;
  priceCents: number;
  /** Dias úteis segundo o provedor; 0 = provedor não informou. */
  deliveryDays: number;
  error: string | null;
};

export type MeRejectedOption = { id: number; name: string; error: string };

export type MeQuoteResult = {
  orderId: string;
  options: MeQuoteOption[];
  rejected: MeRejectedOption[];
};

export function canBuyMeLabel(orderStatus: string, hasShipment: boolean): boolean {
  return !hasShipment && (ME_BUYABLE_STATUSES as readonly string[]).includes(orderStatus);
}

export function isMeShipment(provider: string | null | undefined): boolean {
  return provider === ME_PROVIDER;
}

/** "Correios PAC" / "PAC" — transportadora + serviço, sem barra duplicada. */
export function quoteOptionTitle(option: Pick<MeQuoteOption, "company" | "name">): string {
  return [option.company?.trim(), option.name.trim()].filter(Boolean).join(" ");
}

/** Prazo da cotação; sem prazo do provedor, nunca inventar um número. */
export function quoteOptionDeadline(option: Pick<MeQuoteOption, "deliveryDays">): string {
  return option.deliveryDays > 0 ? `${option.deliveryDays} dia(s) úteis` : "Prazo não informado";
}
