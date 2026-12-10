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
  kind: "secret" | "select";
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
