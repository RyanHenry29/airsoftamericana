/**
 * Domínio central — status machines e regras compartilhadas entre API, loja e admin.
 * Nenhum status é transitório por acidente: toda transição passa por aqui.
 */

// ---------------------------------------------------------------- Pedidos
export const ORDER_STATUSES = [
  "aguardando_pagamento",
  "pagamento_em_processamento",
  "em_analise_antifraude",
  "aguardando_revisao_manual",
  "pagamento_aprovado",
  "separacao",
  "preparando_envio",
  "enviado",
  "entregue",
  "cancelado",
  "reembolsado",
  "em_disputa",
  "chargeback_recebido",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Rótulos únicos do acompanhamento — loja, admin e API leem daqui. */
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  aguardando_pagamento: "Aguardando pagamento",
  pagamento_em_processamento: "Pagamento em processamento",
  em_analise_antifraude: "Em análise de segurança",
  aguardando_revisao_manual: "Aguardando revisão",
  pagamento_aprovado: "Pagamento aprovado",
  separacao: "Em separação",
  preparando_envio: "Preparando envio",
  enviado: "Enviado",
  entregue: "Entregue",
  cancelado: "Cancelado",
  reembolsado: "Reembolsado",
  em_disputa: "Em disputa",
  chargeback_recebido: "Chargeback recebido",
};

export function orderStatusLabel(status: string): string {
  return ORDER_STATUS_LABELS[status as OrderStatus] ?? status.replace(/_/g, " ");
}

/**
 * Rótulos dos eventos de expedição/rastreio. O código do provedor nunca deve
 * chegar ao cliente ("exception", "out_for_delivery"): a linha do tempo usa
 * este mapa. Fallback = orderStatusLabel para estados que também são do pedido
 * (enviado, entregue).
 */
export const SHIPMENT_EVENT_LABELS: Record<string, string> = {
  postado: "Objeto postado",
  enviado: "Enviado",
  em_transito: "Em trânsito",
  in_transit: "Em trânsito",
  saiu_para_entrega: "Saiu para entrega",
  out_for_delivery: "Saiu para entrega",
  aguardando_retirada: "Aguardando retirada na agência",
  entregue: "Entregue",
  delivered: "Entregue",
  exception: "Problema na entrega",
  delivery_exception: "Problema na entrega",
  problema: "Problema na entrega",
  failed: "Falha na entrega",
  devolvido: "Devolvido ao remetente",
  returned: "Devolvido ao remetente",
  cancelado: "Etiqueta cancelada",
  canceled: "Etiqueta cancelada",
  cancelada: "Etiqueta cancelada",
  // Melhor Envio (webhook order.*) — status interno gravado em shipping_events.
  criada: "Etiqueta criada",
  pendente_pagamento: "Etiqueta devolvida ao carrinho",
  paga: "Etiqueta paga",
  gerada: "Etiqueta gerada",
  recebida_no_ponto: "Recebida no ponto de distribuição",
  postada: "Objeto postado",
  nao_entregue: "Não entregue",
  pausada: "Entrega interrompida — ação necessária",
  suspensa: "Encomenda suspensa",
};

export function shipmentEventLabel(status: string): string {
  return SHIPMENT_EVENT_LABELS[status] ?? orderStatusLabel(status);
}

/**
 * Telefone brasileiro em Uma fonte: aceita `5519984504992`,
 * `(19) 98450-4992`, `19 98450 4992` etc. e devolve `+55 (19) 98450-4992`.
 * Nunca duplica o código do país quando ele já veio no valor configurado.
 */
export function formatBrazilianPhone(value: string | null | undefined): string {
  const digits = (value ?? "").replace(/\D/g, "");
  if (!digits) return "";
  const local = digits.startsWith("55") && digits.length >= 12 ? digits.slice(2) : digits;
  if (local.length !== 11 && local.length !== 10) return value?.trim() ?? "";
  const area = local.slice(0, 2);
  const first = local.length === 11 ? local.slice(2, 7) : local.slice(2, 6);
  const second = local.length === 11 ? local.slice(7) : local.slice(6);
  return `+55 (${area}) ${first}-${second}`;
}

/**
 * CPF mascarado para listagens administrativas: nunca expor os 11 dígitos
 * em tabela geral, export ou log. Idempotente — valor já mascarado volta como está.
 */
export function maskCpf(cpf: string | null | undefined): string | null {
  if (cpf == null || cpf.trim() === "") return null;
  if (cpf.includes("*")) return cpf.trim();
  const digits = cpf.replace(/\D/g, "");
  if (digits.length !== 11) return "CPF inválido";
  return `***.***.***-${digits.slice(-2)}`;
}

/**
 * Telefone mascarado para listagens: mantém DDD visível e o final, oculta o miolo.
 * Ex.: +55 (19) 98450-4992 → +55 (19) 9****-4992.
 */
export function maskPhone(phone: string | null | undefined): string | null {
  if (phone == null || phone.trim() === "") return null;
  if (phone.includes("*")) return phone.trim();
  const formatted = formatBrazilianPhone(phone);
  // "+55 (19) 98450-4992" / "+55 (19) 3456-7892"
  const m = formatted.match(/^\+55 \((\d{2})\) (\d{4,5})-(\d{4})$/);
  if (!m) return "***";
  const [, ddd, head, tail] = m;
  const visibleHead = (head ?? "").length === 5 ? (head ?? "").slice(0, 1) : "";
  return `+55 (${ddd}) ${visibleHead}****-${tail}`;
}

/**
 * Decodifica entidades HTML comuns encontradas em nomes importados
 * (ex.: "G&#038;G" → "G&G", "BB&#8217;S" → "BB’S"). Só texto — nunca HTML.
 */
export function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => safeCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => safeCodePoint(Number.parseInt(dec, 10)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function safeCodePoint(cp: number): string {
  if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff) return "";
  try {
    return String.fromCodePoint(cp);
  } catch {
    return "";
  }
}

/** Prontidão operacional do produto — "publicado" sozinho não é "pronto para venda". */
export interface ProductReadinessInput {
  hasSku: boolean;
  hasPrice: boolean;
  hasImage: boolean;
  hasDescription: boolean;
  hasShippingData: boolean;
  hasCategory: boolean;
  ageRuleValid: boolean;
}

export const PRODUCT_READINESS_LABELS: Record<keyof ProductReadinessInput, string> = {
  hasSku: "SKU",
  hasPrice: "preço",
  hasImage: "foto principal",
  hasDescription: "descrição",
  hasShippingData: "peso/dimensões",
  hasCategory: "categoria",
  ageRuleValid: "regra de idade",
};

export function getProductReadiness(p: ProductReadinessInput): {
  ready: boolean;
  missing: Array<keyof ProductReadinessInput>;
} {
  const missing = (Object.entries(p) as Array<[keyof ProductReadinessInput, boolean]>)
    .filter(([, ok]) => !ok)
    .map(([key]) => key);
  return { ready: missing.length === 0, missing };
}

/** Transições válidas — qualquer outra combinação é 409. */
export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  // AUD-15: o webhook pode confirmar o pagamento enquanto o pedido ainda
  // aguarda (checkout criou a cobrança e o webhook chegou primeiro), pode
  // reclassificar risco (antifraude/revisão) e pode aprovar direto do
  // aguardando_pagamento — a aprovação vem do RESULTADO do pagamento, nunca
  // da posição do fluxo.
  aguardando_pagamento: [
    "pagamento_em_processamento",
    "em_analise_antifraude",
    "aguardando_revisao_manual",
    "pagamento_aprovado",
    "cancelado",
  ],
  pagamento_em_processamento: [
    "em_analise_antifraude",
    "aguardando_revisao_manual",
    "pagamento_aprovado",
    "cancelado",
  ],
  em_analise_antifraude: ["aguardando_revisao_manual", "pagamento_aprovado", "cancelado"],
  aguardando_revisao_manual: ["pagamento_aprovado", "cancelado"],
  // Disputa pode ser aberta em QUALQUER momento antes da entrega: o pedido
  // não pode seguir para separação/envio como se o dinheiro não tivesse sido
  // contestado (o webhook de chargeback precisa conseguir mover o pedido).
  pagamento_aprovado: ["separacao", "cancelado", "reembolsado", "em_disputa"],
  separacao: ["preparando_envio", "cancelado", "reembolsado", "em_disputa"],
  preparando_envio: ["enviado", "cancelado", "reembolsado", "em_disputa"],
  enviado: ["entregue", "em_disputa", "chargeback_recebido"],
  entregue: ["em_disputa", "chargeback_recebido", "reembolsado"],
  cancelado: [],
  reembolsado: [],
  em_disputa: ["chargeback_recebido", "reembolsado", "entregue"],
  chargeback_recebido: ["reembolsado"],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

/** Status que ainda ocupam estoque reservado. */
export const RESERVED_STATUSES: readonly OrderStatus[] = [
  "aguardando_pagamento",
  "pagamento_em_processamento",
  "em_analise_antifraude",
  "aguardando_revisao_manual",
  "pagamento_aprovado",
  "separacao",
  "preparando_envio",
];

/**
 * Status de um pedido cujo pagamento ainda NÃO decidiu — é neles que o
 * resultado financeiro (webhook/reconciliação) pode aprovar o pedido.
 * Antifraude e revisão manual são deliberadamente fora: a aprovação por
 * webhook não atropela decisão humana.
 */
export const PAYMENT_PENDING_STATUSES: readonly OrderStatus[] = [
  "aguardando_pagamento",
  "pagamento_em_processamento",
];

export function isTerminal(status: OrderStatus): boolean {
  return ORDER_TRANSITIONS[status].length === 0;
}

// ---------------------------------------------------------------- Pagamentos
export const PAYMENT_METHODS = ["pix", "cartao", "boleto"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = [
  "pendente",
  "autorizado",
  "aprovado",
  "recusado",
  "expirado",
  "estornado",
  "chargeback",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

// ---------------------------------------------------------------- Chargeback
export const CHARGEBACK_STATUSES = [
  "notificado",
  "aguardando_analise",
  "documentacao_pendente",
  "defesa_preparada",
  "defesa_enviada",
  "em_analise",
  "ganho",
  "perdido",
  "encerrado",
] as const;
export type ChargebackStatus = (typeof CHARGEBACK_STATUSES)[number];

// ---------------------------------------------------------------- Antifraude
export const RISK_LEVELS = ["baixo", "medio", "alto"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

/** Faixa operacional → ação padrão (o lojista pode sobrescrever no admin). */
export const RISK_ACTIONS: Record<RiskLevel, "liberar" | "revisar" | "bloquear"> = {
  baixo: "liberar",
  medio: "revisar",
  alto: "bloquear",
};

// ---------------------------------------------------------------- Estoque
export const INVENTORY_MOVEMENT_TYPES = [
  "entrada",
  "saida",
  "ajuste",
  "reserva",
  "liberacao",
  "transferencia",
] as const;
export type InventoryMovementType = (typeof INVENTORY_MOVEMENT_TYPES)[number];

/**
 * disponível = físico - reservado. Nunca pode ficar negativo.
 */
export function availableStock(physical: number, reserved: number): number {
  return physical - reserved;
}
