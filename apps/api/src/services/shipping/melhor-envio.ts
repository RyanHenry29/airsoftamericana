// language: TS, file: apps/api/src/services/shipping/melhor-envio.ts, target: Fastify 5
/**
 * Cliente da API do Melhor Envio (sandbox por padrão).
 *
 * Regras de ouro:
 * - Sem token configurado, NENHUMA chamada é feita — quem chama recebe
 *   MelhorEnvioNotConfiguredError e traduz para 503 rotulado.
 * - Toda requisição carrega User-Agent (exigido pela API) e Content-Type JSON.
 * - Webhook: assinatura = HMAC-SHA256(corpo bruto, secret do aplicativo),
 *   comparada em tempo constante. Formato aceito: base64 (padrão) ou hex.
 * - O `fetch` é injetável para teste — nenhum teste toca a rede.
 */
import crypto from "node:crypto";
import type { Config } from "../../config.js";

export const MELHOR_ENVIO_PROVIDER = "melhor_envio" as const;

const BASE_URLS = {
  sandbox: "https://sandbox.melhorenvio.com.br",
  production: "https://melhorenvio.com.br",
} as const;

export class MelhorEnvioNotConfiguredError extends Error {
  constructor() {
    super(
      "Melhor Envio não configurado: defina MELHOR_ENVIO_TOKEN no ambiente " +
        "(CLIENT_ID/SECRET sozinhos não autenticam — o client secret só é usado como " +
        "segredo do webhook quando MELHOR_ENVIO_WEBHOOK_SECRET está vazio).",
    );
    this.name = "MelhorEnvioNotConfiguredError";
  }
}

export class MelhorEnvioApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
    this.name = "MelhorEnvioApiError";
  }
}

export type MelhorEnvioEnv = "sandbox" | "production";

export interface MelhorEnvioRuntime {
  env: MelhorEnvioEnv;
  baseUrl: string;
  token: string;
  userAgent: string;
}

/** Lê a config de runtime; null quando a integração está desligada. */
export function melhorEnvioFromConfig(config: Pick<Config, "MELHOR_ENVIO_ENV" | "MELHOR_ENVIO_TOKEN" | "MELHOR_ENVIO_USER_AGENT">): MelhorEnvioRuntime | null {
  const token = (config.MELHOR_ENVIO_TOKEN ?? "").trim();
  if (!token) return null;
  const env: MelhorEnvioEnv = config.MELHOR_ENVIO_ENV === "production" ? "production" : "sandbox";
  return {
    env,
    baseUrl: BASE_URLS[env],
    token,
    userAgent: (config.MELHOR_ENVIO_USER_AGENT ?? "").trim() || "Airsoft Americana (suporte@airsoftamericana.com.br)",
  };
}

/** Leitura AO VIVO de process.env — usada pelas rotas (testável via stubEnv). */
export function melhorEnvioFromProcessEnv(env: NodeJS.ProcessEnv = process.env): MelhorEnvioRuntime | null {
  return melhorEnvioFromConfig({
    MELHOR_ENVIO_ENV: env.MELHOR_ENVIO_ENV,
    MELHOR_ENVIO_TOKEN: env.MELHOR_ENVIO_TOKEN,
    MELHOR_ENVIO_USER_AGENT: env.MELHOR_ENVIO_USER_AGENT,
  } as Pick<Config, "MELHOR_ENVIO_ENV" | "MELHOR_ENVIO_TOKEN" | "MELHOR_ENVIO_USER_AGENT">);
}

/** Secret do webhook: override explícito ou o client secret do aplicativo. */
export function melhorEnvioWebhookSecret(config: Pick<Config, "MELHOR_ENVIO_WEBHOOK_SECRET" | "MELHOR_ENVIO_CLIENT_SECRET">): string {
  return (config.MELHOR_ENVIO_WEBHOOK_SECRET ?? "").trim() || (config.MELHOR_ENVIO_CLIENT_SECRET ?? "").trim();
}

/** Leitura AO VIVO do secret — usada pela rota de webhook (testável via stubEnv). */
export function melhorEnvioWebhookSecretFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return (env.MELHOR_ENVIO_WEBHOOK_SECRET ?? "").trim() || (env.MELHOR_ENVIO_CLIENT_SECRET ?? "").trim();
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

const defaultFetch: FetchLike = (input, init) => fetch(input, init);

async function apiFetch<T>(
  runtime: MelhorEnvioRuntime,
  path: string,
  init: { method?: string; body?: unknown },
  fetchImpl: FetchLike,
): Promise<T> {
  const res = await fetchImpl(`${runtime.baseUrl}${path}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${runtime.token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": runtime.userAgent,
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    // Timeout explícito (mesmo padrão dos adapters de pagamento): provedor
    // travado não pode pendurar cotação/sync até o limite da plataforma.
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { raw: text };
  }
  if (!res.ok) {
    throw new MelhorEnvioApiError(`Melhor Envio respondeu ${res.status} em ${path}`, res.status, parsed);
  }
  return parsed as T;
}

// ───────────────────────────── Cotação ─────────────────────────────

export interface MelhorEnvioQuoteProduct {
  id: string;
  width: number; // cm
  height: number; // cm
  length: number; // cm
  weight: number; // kg
  insurance_value: number; // R$
  quantity: number;
}

export interface MelhorEnvioQuoteVolume {
  width: number; // cm
  height: number; // cm
  length: number; // cm
  weight: number; // kg
  insurance: number; // R$
}

export interface MelhorEnvioQuoteInput {
  fromPostalCode: string;
  toPostalCode: string;
  /** Um dos dois é obrigatório: products (empacotamento da transportadora) ou volumes (caixas prontas). */
  products?: MelhorEnvioQuoteProduct[];
  volumes?: MelhorEnvioQuoteVolume[];
  options?: { receipt?: boolean; own_hand?: boolean };
  /** Serviços específicos ("1,2,18"); omitido = todos os disponíveis. */
  services?: string;
}

export interface MelhorEnvioQuoteOption {
  id: number;
  name: string;
  company: string | null;
  /** Preço com as customizações da conta (use este). */
  priceCents: number;
  /** Prazo em dias úteis com as customizações da conta (use este). */
  deliveryDays: number;
  error: string | null;
  raw: Record<string, unknown>;
}

function brlToCents(value: unknown): number {
  const n = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function parseQuoteResponse(body: unknown): MelhorEnvioQuoteOption[] {
  if (!Array.isArray(body)) return [];
  return body.map((entry) => {
    const e = asRecord(entry);
    const company = e.company == null ? null : typeof e.company === "string" ? e.company : String(asRecord(e.company).name ?? "") || null;
    const rawPrice = typeof e.custom_price === "string" || typeof e.custom_price === "number" ? e.custom_price : e.price;
    const rawDays = typeof e.custom_delivery_time === "number" ? e.custom_delivery_time : typeof e.delivery_time === "number" ? e.delivery_time : Number(e.custom_delivery_time ?? e.delivery_time ?? 0);
    return {
      id: Number(e.id ?? 0),
      name: String(e.name ?? ""),
      company,
      priceCents: brlToCents(rawPrice),
      deliveryDays: Number.isFinite(rawDays) ? Math.trunc(rawDays) : 0,
      error: typeof e.error === "string" && e.error ? e.error : null,
      raw: e,
    };
  });
}

export async function quoteShipment(
  runtime: MelhorEnvioRuntime,
  input: MelhorEnvioQuoteInput,
  fetchImpl: FetchLike = defaultFetch,
): Promise<MelhorEnvioQuoteOption[]> {
  const hasProducts = !!input.products?.length;
  const hasVolumes = !!input.volumes?.length;
  if (hasProducts === hasVolumes) {
    throw new MelhorEnvioApiError("Informe products OU volumes (exatamente um)", 400, null);
  }
  const body = {
    from: { postal_code: input.fromPostalCode.replace(/\D/g, "") },
    to: { postal_code: input.toPostalCode.replace(/\D/g, "") },
    ...(hasProducts
      ? { products: input.products }
      : {
          // A API espera insurance_value (snake) em volumes — comprovado na
          // cotação real: com `insurance` o valor declarado era ignorado.
          volumes: input.volumes!.map((v) => ({
            width: v.width,
            height: v.height,
            length: v.length,
            weight: v.weight,
            insurance_value: v.insurance,
          })),
        }),
    options: { receipt: input.options?.receipt ?? false, own_hand: input.options?.own_hand ?? false },
    ...(input.services ? { services: input.services } : {}),
  };
  const res = await apiFetch<unknown>(runtime, "/api/v2/me/shipment/calculate", { method: "POST", body }, fetchImpl);
  return parseQuoteResponse(res);
}

// ─────────────────────── Compra e geração de etiqueta ───────────────────────

export interface MelhorEnvioCartShipmentInput {
  service: number;
  from: {
    name: string;
    phone?: string;
    document?: string;
    companyDocument?: string;
    stateRegister?: string;
    address: string;
    complement?: string;
    number: string;
    district: string;
    city: string;
    stateAbbr: string;
    postalCode: string;
    email?: string;
  };
  to: {
    name: string;
    phone?: string;
    document?: string;
    address: string;
    complement?: string;
    number: string;
    district: string;
    city: string;
    stateAbbr: string;
    postalCode: string;
    email?: string;
  };
  products: Array<{ name: string; quantity: number; unitary_value: number }>;
  volumes: Array<{ height: number; width: number; length: number; weight: number }>;
  insuranceValueCents?: number;
  invoiceKey?: string;
  /** Identificação que volta no webhook — use o número do pedido. */
  tag?: string;
  platform?: string;
}

export interface MelhorEnvioCartResult {
  id: string;
  protocol: string | null;
  raw: Record<string, unknown>;
}

export async function addShipmentToCart(
  runtime: MelhorEnvioRuntime,
  input: MelhorEnvioCartShipmentInput,
  fetchImpl: FetchLike = defaultFetch,
): Promise<MelhorEnvioCartResult> {
  const party = (p: MelhorEnvioCartShipmentInput["from"]) => ({
    name: p.name,
    ...(p.email ? { email: p.email } : {}),
    ...(p.phone ? { phone: p.phone.replace(/\D/g, "") } : {}),
    ...("companyDocument" in p && p.companyDocument ? { company_document: p.companyDocument.replace(/\D/g, "") } : {}),
    ...("stateRegister" in p && p.stateRegister ? { state_register: p.stateRegister } : {}),
    ...(p.document ? { document: p.document.replace(/\D/g, "") } : {}),
    address: p.address,
    ...(p.complement ? { complement: p.complement } : {}),
    number: p.number,
    district: p.district,
    city: p.city,
    state_abbr: p.stateAbbr,
    postal_code: p.postalCode.replace(/\D/g, ""),
    country_id: "BR",
  });
  const body = {
    service: input.service,
    from: party(input.from),
    to: party(input.to),
    products: input.products.map((p) => ({ name: p.name, quantity: String(p.quantity), unitary_value: String(p.unitary_value) })),
    volumes: input.volumes,
    options: {
      platform: input.platform ?? "Airsoft Americana",
      insurance_value: input.insuranceValueCents ? input.insuranceValueCents / 100 : 0,
      receipt: false,
      own_hand: false,
      ...(input.invoiceKey ? { invoice: { key: input.invoiceKey } } : {}),
      ...(input.tag ? { tags: [{ tag: input.tag, url: null }] } : {}),
    },
  };
  const res = await apiFetch<unknown>(runtime, "/api/v2/me/cart", { method: "POST", body }, fetchImpl);
  const record = asRecord(res);
  const id = typeof record.id === "string" ? record.id : String(record.id ?? "");
  if (!id) throw new MelhorEnvioApiError("Resposta do carrinho sem id da etiqueta", 200, res);
  return { id, protocol: typeof record.protocol === "string" ? record.protocol : null, raw: record };
}

/** Compra (paga) as etiquetas no carrinho. Exige saldo na carteira Melhor Envio. */
export async function checkoutCart(
  runtime: MelhorEnvioRuntime,
  orderIds: string[],
  fetchImpl: FetchLike = defaultFetch,
): Promise<unknown> {
  return apiFetch(runtime, "/api/v2/me/shipment/checkout", { method: "POST", body: { orders: orderIds } }, fetchImpl);
}

/** Gera as etiquetas pagas (libera impressão). Válidas por 20 dias. */
export async function generateLabels(
  runtime: MelhorEnvioRuntime,
  orderIds: string[],
  fetchImpl: FetchLike = defaultFetch,
): Promise<unknown> {
  return apiFetch(runtime, "/api/v2/me/shipment/generate", { method: "POST", body: { orders: orderIds } }, fetchImpl);
}

export async function trackShipments(
  runtime: MelhorEnvioRuntime,
  orderIds: string[],
  fetchImpl: FetchLike = defaultFetch,
): Promise<unknown> {
  return apiFetch(runtime, "/api/v2/me/shipment/tracking", { method: "POST", body: { orders: orderIds } }, fetchImpl);
}

// ───────────────────── Rastreio (resposta defensiva) ─────────────────────

export interface MelhorEnvioTrackingEntry {
  id: string;
  status: string | null;
  tracking: string | null;
  trackingUrl: string | null;
  protocol: string | null;
}

/**
 * A resposta de /shipment/tracking não é documentada com rigor público —
 * normaliza qualquer formato razoável: array direto, objeto indexado por id,
 * ou { data: [...] }. Nunca lança: resposta irreconhecível vira [].
 */
export function parseTrackingResponse(body: unknown): MelhorEnvioTrackingEntry[] {
  const out: MelhorEnvioTrackingEntry[] = [];
  const push = (value: unknown) => {
    const rec = asRecord(value);
    const id = typeof rec.id === "string" ? rec.id : typeof rec.id === "number" ? String(rec.id) : null;
    if (!id) return;
    const str = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);
    out.push({
      id,
      status: str(rec.status),
      tracking: str(rec.tracking),
      trackingUrl: str(rec.tracking_url),
      protocol: str(rec.protocol),
    });
  };
  if (Array.isArray(body)) {
    for (const item of body) push(item);
    return out;
  }
  if (body && typeof body === "object") {
    const rec = body as Record<string, unknown>;
    const data = rec.data;
    if (Array.isArray(data)) {
      for (const item of data) push(item);
      return out;
    }
    for (const value of Object.values(rec)) {
      if (Array.isArray(value)) for (const item of value) push(item);
      else if (value && typeof value === "object") push(value);
    }
  }
  return out;
}

// ───────────────────────── Webhook: assinatura ─────────────────────────

/**
 * Verifica `X-ME-Signature`: HMAC-SHA256 do CORPO BRUTO com o secret do
 * aplicativo. O provedor envia base64; aceitamos hex como cortesia de
 * interoperabilidade — a comparação é sempre em tempo constante.
 */
export function verifyMelhorEnvioSignature(secret: string, rawBody: string, signatureHeader: string | undefined): boolean {
  const signature = (signatureHeader ?? "").trim();
  if (!secret || !signature) return false;
  const digest = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest();
  const candidates: Buffer[] = [digest];
  let given: Buffer | null = null;
  if (/^[0-9a-fA-F]{64}$/.test(signature)) {
    given = Buffer.from(signature, "hex");
  } else {
    try {
      given = Buffer.from(signature, "base64");
    } catch {
      return false;
    }
  }
  if (given.length !== 32) return false;
  return crypto.timingSafeEqual(given, candidates[0]!);
}

// ───────────────────────── Webhook: parsing ─────────────────────────

export const MELHOR_ENVIO_EVENTS = [
  "order.created",
  "order.pending",
  "order.released",
  "order.generated",
  "order.received",
  "order.posted",
  "order.delivered",
  "order.cancelled",
  "order.undelivered",
  "order.paused",
  "order.suspended",
] as const;
export type MelhorEnvioEventType = (typeof MELHOR_ENVIO_EVENTS)[number] | (string & {});

export interface MelhorEnvioWebhook {
  event: MelhorEnvioEventType;
  data: {
    id: string;
    protocol: string | null;
    status: string | null;
    tracking: string | null;
    trackingUrl: string | null;
    postedAt: string | null;
    deliveredAt: string | null;
    createdAt: string | null;
  };
  raw: Record<string, unknown>;
}

export function parseMelhorEnvioWebhook(rawBody: string): MelhorEnvioWebhook {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    throw new Error("Webhook Melhor Envio: corpo não é JSON válido");
  }
  const top = asRecord(body);
  const data = asRecord(top.data);
  const event = typeof top.event === "string" ? top.event : "";
  if (!event || typeof data.id !== "string" || !data.id) {
    throw new Error("Webhook Melhor Envio: payload sem event/data.id");
  }
  const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
  return {
    event,
    data: {
      id: data.id,
      protocol: str(data.protocol),
      status: str(data.status),
      tracking: str(data.tracking),
      trackingUrl: str(data.tracking_url),
      postedAt: str(data.posted_at),
      deliveredAt: str(data.delivered_at),
      createdAt: str(data.created_at),
    },
    raw: top,
  };
}

/** id estável p/ idempotência — o provedor não envia id de evento. */
export function melhorEnvioEventId(rawBody: string): string {
  return crypto.createHash("sha256").update(rawBody, "utf8").digest("hex");
}

export interface MappedShipmentEvent {
  status: string;
  description: string;
}

const EVENT_MAP: Record<string, MappedShipmentEvent> = {
  "order.created": { status: "criada", description: "Etiqueta criada no Melhor Envio" },
  "order.pending": { status: "pendente_pagamento", description: "Etiqueta devolvida ao carrinho (não paga)" },
  "order.released": { status: "paga", description: "Etiqueta paga" },
  "order.generated": { status: "gerada", description: "Etiqueta gerada" },
  "order.received": { status: "recebida_no_ponto", description: "Encomenda recebida no ponto de distribuição" },
  "order.posted": { status: "postada", description: "Objeto postado" },
  "order.delivered": { status: "entregue", description: "Entregue" },
  "order.cancelled": { status: "cancelada", description: "Etiqueta cancelada" },
  "order.undelivered": { status: "nao_entregue", description: "Não entregue" },
  "order.paused": { status: "pausada", description: "Entrega interrompida — ação necessária do destinatário" },
  "order.suspended": { status: "suspensa", description: "Encomenda suspensa" },
};

export function mapMelhorEnvioEvent(event: string): MappedShipmentEvent {
  return (
    EVENT_MAP[event] ?? {
      status: event.replace(/^order\./, "").replace(/[^a-z0-9_]/gi, "_").toLowerCase() || "evento_desconhecido",
      description: `Evento do provedor: ${event}`,
    }
  );
}
