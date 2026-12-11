// language: TS, file: apps/admin/src/app/(panel)/gateways/gateway-config.ts, target: Next.js admin

export type ProviderId = "mercadopago" | "pagbank" | "cielo";
export type PaymentMethod = "pix" | "cartao" | "boleto";

export type Gateway = {
  id?: string;
  provider: string;
  enabled: boolean;
  isDefault: boolean;
  methods: string[];
  captureAfterReview: boolean;
  require3ds: boolean;
  pixDiscountPercent: number;
  hasCredentials: boolean;
  updatedAt?: string;
};

export type GatewayForm = {
  enabled: boolean;
  isDefault: boolean;
  methods: PaymentMethod[];
  captureAfterReview: boolean;
  require3ds: boolean;
  pixDiscountPercent: number;
};

export type CredentialField = {
  key: string;
  label: string;
  hint: string;
  kind: "secret" | "select" | "text";
  options?: Array<{ value: string; label: string }>;
};

export type Provider = {
  id: ProviderId;
  label: string;
  shortLabel: string;
  description: string;
  methods: PaymentMethod[];
  defaultMethods: PaymentMethod[];
  fields: CredentialField[];
};

export const METHOD_LABELS: Record<PaymentMethod, string> = {
  pix: "Pix",
  cartao: "Cartão",
  boleto: "Boleto",
};

export const PROVIDERS: Provider[] = [
  {
    id: "mercadopago",
    label: "Mercado Pago",
    shortLabel: "MP",
    description: "Pix, cartão e boleto pela conta do Mercado Pago.",
    methods: ["pix", "cartao", "boleto"],
    defaultMethods: ["pix", "cartao", "boleto"],
    fields: [
      {
        key: "accessToken",
        label: "Access token",
        hint: "Token da aplicação usado para criar e consultar cobranças.",
        kind: "secret",
      },
      {
        key: "webhookSecret",
        label: "Segredo do webhook",
        hint: "Chave de assinatura das notificações. Sem ela, o webhook é recusado.",
        kind: "secret",
      },
    ],
  },
  {
    id: "pagbank",
    label: "PagBank",
    shortLabel: "PB",
    description: "Pix, cartão e boleto pela API de Pedidos do PagBank.",
    methods: ["pix", "cartao", "boleto"],
    defaultMethods: ["pix", "cartao", "boleto"],
    fields: [
      {
        key: "apiKey",
        label: "Token da API",
        hint: "Token com acesso à API de Pedidos. É gravado como apiKey, campo lido pelo adaptador.",
        kind: "secret",
      },
    ],
  },
  {
    id: "cielo",
    label: "Cielo",
    shortLabel: "C",
    description: "Cartão de crédito pela API Cielo 3.0.",
    methods: ["cartao"],
    defaultMethods: ["cartao"],
    fields: [
      {
        key: "merchantId",
        label: "Merchant ID",
        hint: "Identificador do estabelecimento na Cielo.",
        kind: "secret",
      },
      {
        key: "merchantKey",
        label: "Merchant Key",
        hint: "Chave secreta do estabelecimento na Cielo.",
        kind: "secret",
      },
      {
        key: "environment",
        label: "Ambiente",
        hint: "Produção usa o endpoint transacional; sandbox é somente homologação.",
        kind: "select",
        options: [
          { value: "production", label: "Produção" },
          { value: "sandbox", label: "Sandbox — homologação" },
        ],
      },
    ],
  },
];

export function providerById(id: ProviderId): Provider {
  const provider = PROVIDERS.find((item) => item.id === id);
  if (!provider) throw new Error(`Provedor desconhecido: ${id}`);
  return provider;
}

export function initialCredentials(provider: Provider): Record<string, string> {
  return Object.fromEntries(
    provider.fields.map((field) => [
      field.key,
      field.kind === "select" ? field.options?.[0]?.value ?? "" : "",
    ]),
  );
}

export function formForGateway(provider: Provider, gateway?: Gateway): GatewayForm {
  const supported = new Set(provider.methods);
  const savedMethods = Array.isArray(gateway?.methods)
    ? gateway.methods.filter((method): method is PaymentMethod =>
        supported.has(method as PaymentMethod),
      )
    : null;

  const methods = savedMethods ?? [...provider.defaultMethods];
  const hasCard = methods.includes("cartao");
  return {
    enabled: gateway?.enabled ?? false,
    isDefault: gateway?.isDefault ?? false,
    methods,
    captureAfterReview: hasCard && (gateway?.captureAfterReview ?? false),
    require3ds: hasCard && (gateway?.require3ds ?? false),
    pixDiscountPercent: gateway?.pixDiscountPercent ?? 0,
  };
}

export function validateGateway(
  provider: Provider,
  form: GatewayForm,
  credentials: Record<string, string>,
  hasCredentials: boolean,
): string | null {
  if (form.isDefault && !form.enabled) {
    return "Ative o provedor antes de defini-lo como padrão.";
  }
  if (form.enabled && form.methods.length === 0) {
    return "Selecione ao menos um método de pagamento para ativar o provedor.";
  }
  if (form.methods.some((method) => !provider.methods.includes(method))) {
    return `O método escolhido não é suportado pelo adaptador ${provider.label}.`;
  }
  if (!Number.isInteger(form.pixDiscountPercent) || form.pixDiscountPercent < 0 || form.pixDiscountPercent > 100) {
    return "O desconto Pix deve ser um número inteiro entre 0 e 100.";
  }

  const secretFields = provider.fields.filter((field) => field.kind === "secret");
  const replacing = secretFields.some((field) => Boolean(credentials[field.key]?.trim()));
  if (form.enabled && !hasCredentials && !replacing) {
    return "Informe as credenciais antes de ativar o provedor.";
  }
  if (replacing) {
    const missing = secretFields.find((field) => !credentials[field.key]?.trim());
    if (missing) {
      return `Preencha ${missing.label} para substituir o conjunto de credenciais.`;
    }
    for (const field of provider.fields) {
      if (field.kind === "select" && !field.options?.some((option) => option.value === credentials[field.key])) {
        return `Selecione um valor válido para ${field.label}.`;
      }
    }
  }
  return null;
}

/** Campos do gateway genérico (PAG-01): ordem = ordem dos campos na tela. */
export const GENERIC_CREDENTIAL_FIELDS: CredentialField[] = [
  {
    key: "baseUrl",
    label: "URL base da API",
    hint: "Base das chamadas HTTP do provedor, ex.: https://api.provedor.com.",
    kind: "text",
  },
  {
    key: "apiKey",
    label: "Chave de API",
    hint: "Credencial principal enviada ao provedor. Gravada cifrada no servidor.",
    kind: "secret",
  },
  {
    key: "accountId",
    label: "ID da conta (opcional)",
    hint: "Identificador do estabelecimento, quando o provedor ecoa a conta no webhook.",
    kind: "text",
  },
  {
    key: "webhookSecret",
    label: "Segredo do webhook (opcional)",
    hint: "Chave do HMAC-SHA256 das notificações. Sem segredo nem chave, a assinatura usa a chave de API.",
    kind: "secret",
  },
  {
    key: "webhookSignatureHeader",
    label: "Cabeçalho da assinatura (opcional)",
    hint: "Nome do header com a assinatura, ex.: x-signature. Padrão do adaptador quando vazio.",
    kind: "text",
  },
  {
    key: "createPaymentPath",
    label: "Caminho de criação (opcional)",
    hint: "Ex.: /v1/payments. Padrão do adaptador quando vazio.",
    kind: "text",
  },
  {
    key: "capturePath",
    label: "Caminho de captura (opcional)",
    hint: "Com {id} no lugar do identificador, ex.: /v1/payments/{id}/capture.",
    kind: "text",
  },
  {
    key: "refundPath",
    label: "Caminho de estorno (opcional)",
    hint: "Com {id} no lugar do identificador, ex.: /v1/payments/{id}/refund.",
    kind: "text",
  },
  {
    key: "queryPath",
    label: "Caminho de consulta (opcional)",
    hint: "Com {id} no lugar do identificador transacional.",
    kind: "text",
  },
  {
    key: "queryByOrderPath",
    label: "Caminho por pedido (opcional)",
    hint: "Com {id} no lugar do nosso número de pedido, para reconciliação.",
    kind: "text",
  },
  {
    key: "environment",
    label: "Ambiente",
    hint: "Em produção, sandbox é recusado pelo servidor (AUD-02).",
    kind: "select",
    options: [
      { value: "production", label: "Produção" },
      { value: "sandbox", label: "Sandbox — homologação" },
    ],
  },
];

export function isSpecializedProvider(provider: string): boolean {
  return PROVIDERS.some((item) => item.id === provider);
}

export function initialGenericCredentials(): Record<string, string> {
  return Object.fromEntries(
    GENERIC_CREDENTIAL_FIELDS.map((field) => [
      field.key,
      field.kind === "select" ? field.options?.[0]?.value ?? "" : "",
    ]),
  );
}

const GENERIC_SLUG_PATTERN = /^[a-z][a-z0-9_-]{1,30}$/;

export function validateGenericGateway(args: {
  slug: string;
  enabled: boolean;
  isDefault: boolean;
  methods: PaymentMethod[];
  credentials: Record<string, string>;
  hasCredentials: boolean;
}): string | null {
  const { slug, enabled, isDefault, methods, credentials, hasCredentials } = args;
  if (!GENERIC_SLUG_PATTERN.test(slug) || slug === "sandbox" || isSpecializedProvider(slug)) {
    return "Use letras minúsculas, números, hífen ou underscore no identificador (2 a 31 caracteres). “sandbox” é reservado aos testes internos.";
  }
  if (isDefault && !enabled) {
    return "Ative o provedor antes de defini-lo como padrão.";
  }
  if (enabled && methods.length === 0) {
    return "Selecione ao menos um método de pagamento para ativar o provedor.";
  }
  const baseUrl = credentials.baseUrl?.trim() ?? "";
  const apiKey = credentials.apiKey?.trim() ?? "";
  const replacing = Boolean(baseUrl || apiKey);
  if (replacing && (!baseUrl || !apiKey)) {
    return "URL base e chave de API são obrigatórias juntas para substituir as credenciais.";
  }
  if (baseUrl) {
    try {
      const parsed = new URL(baseUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("protocolo");
    } catch {
      return "Informe uma URL base válida (http ou https) do provedor.";
    }
  }
  const environment = credentials.environment?.trim() ?? "";
  if (environment && environment !== "production" && environment !== "sandbox") {
    return "Selecione Produção ou Sandbox (homologação) no ambiente.";
  }
  if (enabled && !hasCredentials && !replacing) {
    return "Informe URL base e chave de API antes de ativar o provedor.";
  }
  return null;
}

export function genericCredentialsForSave(
  credentials: Record<string, string>,
): Record<string, string> | undefined {
  const baseUrl = credentials.baseUrl?.trim() ?? "";
  const apiKey = credentials.apiKey?.trim() ?? "";
  if (!baseUrl && !apiKey) return undefined;
  if (!baseUrl || !apiKey) return undefined;
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
  } catch {
    return undefined;
  }
  const result: Record<string, string> = { baseUrl, apiKey };
  for (const key of [
    "accountId",
    "webhookSecret",
    "webhookSignatureHeader",
    "createPaymentPath",
    "capturePath",
    "refundPath",
    "queryPath",
    "queryByOrderPath",
  ]) {
    const value = credentials[key]?.trim() ?? "";
    if (value) result[key] = value;
  }
  const environment = credentials.environment?.trim() ?? "";
  if (environment === "production" || environment === "sandbox") result.environment = environment;
  return result;
}

export function credentialsForSave(
  provider: Provider,
  credentials: Record<string, string>,
): Record<string, string> | undefined {
  const secretFields = provider.fields.filter((field) => field.kind === "secret");
  const replacing = secretFields.some((field) => Boolean(credentials[field.key]?.trim()));
  if (!replacing) return undefined;
  // Defesa adicional: mesmo se um chamador ignorar validateGateway, uma
  // credencial parcial nunca substitui o conjunto cifrado que já funciona.
  if (secretFields.some((field) => !credentials[field.key]?.trim())) return undefined;
  const invalidSelect = provider.fields.some(
    (field) => field.kind === "select" && !field.options?.some((option) => option.value === credentials[field.key]),
  );
  if (invalidSelect) return undefined;
  return Object.fromEntries(
    provider.fields.map((field) => [field.key, credentials[field.key]?.trim() ?? ""]),
  );
}
