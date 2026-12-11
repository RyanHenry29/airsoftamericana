// language: TS, file: apps/admin/src/app/(panel)/gateways/gateway-config.test.ts, target: Vitest
import { describe, expect, it } from "vitest";
import {
  GENERIC_CREDENTIAL_FIELDS,
  PROVIDERS,
  credentialsForSave,
  formForGateway,
  genericCredentialsForSave,
  initialCredentials,
  initialGenericCredentials,
  isSpecializedProvider,
  providerById,
  validateGateway,
  validateGenericGateway,
  type GatewayForm,
} from "./gateway-config";

function validForm(overrides: Partial<GatewayForm> = {}): GatewayForm {
  return {
    enabled: true,
    isDefault: false,
    methods: ["pix"],
    captureAfterReview: false,
    require3ds: false,
    pixDiscountPercent: 5,
    ...overrides,
  };
}

describe("configuração de gateways", () => {
  it("usa os campos que os adaptadores realmente leem", () => {
    expect(providerById("mercadopago").fields.map((field) => field.key)).toEqual([
      "accessToken",
      "webhookSecret",
    ]);
    expect(providerById("pagbank").fields.map((field) => field.key)).toEqual(["apiKey"]);
    expect(providerById("cielo").fields.map((field) => field.key)).toEqual([
      "merchantId",
      "merchantKey",
      "environment",
    ]);
  });

  it("restringe a Cielo a cartão e descarta métodos antigos incompatíveis", () => {
    const cielo = providerById("cielo");
    const form = formForGateway(cielo, {
      provider: "cielo",
      enabled: true,
      isDefault: false,
      methods: ["pix", "cartao", "boleto"],
      captureAfterReview: false,
      require3ds: true,
      pixDiscountPercent: 0,
      hasCredentials: true,
    });
    expect(form.methods).toEqual(["cartao"]);
    expect(cielo.defaultMethods).toEqual(["cartao"]);

    const withoutCard = formForGateway(cielo, {
      provider: "cielo",
      enabled: false,
      isDefault: false,
      methods: [],
      captureAfterReview: true,
      require3ds: true,
      pixDiscountPercent: 0,
      hasCredentials: false,
    });
    expect(withoutCard.captureAfterReview).toBe(false);
    expect(withoutCard.require3ds).toBe(false);
  });

  it("não deixa ativar um provedor sem credencial", () => {
    const provider = PROVIDERS[0]!;
    expect(validateGateway(provider, validForm(), initialCredentials(provider), false)).toBe(
      "Informe as credenciais antes de ativar o provedor.",
    );
  });

  it("exige o conjunto completo ao substituir credenciais cifradas", () => {
    const provider = providerById("mercadopago");
    const credentials = { ...initialCredentials(provider), accessToken: "token-de-teste" };
    expect(validateGateway(provider, validForm(), credentials, true)).toBe(
      "Preencha Segredo do webhook para substituir o conjunto de credenciais.",
    );
    expect(credentialsForSave(provider, credentials)).toBeUndefined();
  });

  it("envia todas as credenciais novas e nunca envia segredos parciais", () => {
    const provider = providerById("mercadopago");
    const credentials = {
      accessToken: "  token-de-teste  ",
      webhookSecret: "  segredo-de-teste  ",
    };
    expect(validateGateway(provider, validForm(), credentials, false)).toBeNull();
    expect(credentialsForSave(provider, credentials)).toEqual({
      accessToken: "token-de-teste",
      webhookSecret: "segredo-de-teste",
    });
  });

  it("preserva credenciais atuais quando todos os campos secretos ficam vazios", () => {
    const provider = providerById("cielo");
    const credentials = initialCredentials(provider);
    expect(validateGateway(provider, validForm({ methods: ["cartao"] }), credentials, true)).toBeNull();
    expect(credentialsForSave(provider, credentials)).toBeUndefined();
  });

  it("impede padrão inativo, provedor sem métodos e desconto inválido", () => {
    const provider = providerById("pagbank");
    const credentials = { apiKey: "token-de-teste" };
    expect(
      validateGateway(provider, validForm({ enabled: false, isDefault: true }), credentials, false),
    ).toBe("Ative o provedor antes de defini-lo como padrão.");
    expect(
      validateGateway(provider, validForm({ methods: [] }), credentials, false),
    ).toBe("Selecione ao menos um método de pagamento para ativar o provedor.");
    expect(
      validateGateway(provider, validForm({ pixDiscountPercent: 2.5 }), credentials, false),
    ).toBe("O desconto Pix deve ser um número inteiro entre 0 e 100.");
    expect(
      validateGateway(provider, validForm({ methods: ["boleto"], pixDiscountPercent: 101 }), credentials, false),
    ).toBe("O desconto Pix deve ser um número inteiro entre 0 e 100.");
  });

  it("permite salvar provedor inativo sem credenciais para configuração posterior", () => {
    const provider = providerById("pagbank");
    const form = validForm({ enabled: false, isDefault: false, methods: [] });
    expect(validateGateway(provider, form, initialCredentials(provider), false)).toBeNull();
  });

  it("gateway genérico: valida slug, URL base e o par baseUrl+apiKey", () => {
    const base = {
      slug: "meu_gateway",
      enabled: true,
      isDefault: false,
      methods: ["pix"] as const,
      hasCredentials: false,
    };
    const creds = initialGenericCredentials();
    expect(validateGenericGateway({ ...base, methods: [...base.methods], credentials: creds })).toMatch(
      /URL base e chave/,
    );
    expect(
      validateGenericGateway({
        ...base,
        methods: [...base.methods],
        credentials: { ...creds, baseUrl: "não-é-url", apiKey: "k" },
      }),
    ).toMatch(/URL base válida/);
    expect(
      validateGenericGateway({
        ...base,
        methods: [...base.methods],
        credentials: { ...creds, baseUrl: "https://gw.example.com", apiKey: "k" },
      }),
    ).toBeNull();
    expect(
      validateGenericGateway({ ...base, slug: "sandbox", methods: [...base.methods], credentials: creds }),
    ).toMatch(/identificador/);
    expect(
      validateGenericGateway({ ...base, slug: "GW Maiúsculo", methods: [...base.methods], credentials: creds }),
    ).toMatch(/identificador/);
    // Rascunho desabilitado sem credenciais continua salvável (como nos oficiais).
    expect(
      validateGenericGateway({
        ...base,
        enabled: false,
        methods: [],
        credentials: creds,
      }),
    ).toBeNull();
  });

  it("gateway genérico: save só com o conjunto completo; opcionais vazios ficam fora", () => {
    expect(genericCredentialsForSave(initialGenericCredentials())).toBeUndefined();
    expect(genericCredentialsForSave({ baseUrl: "https://gw.example.com", apiKey: "" })).toBeUndefined();
    expect(
      genericCredentialsForSave({
        ...initialGenericCredentials(),
        baseUrl: " https://gw.example.com ",
        apiKey: " chave ",
        accountId: " acc-1 ",
        createPaymentPath: " /v1/payments ",
        environment: "production",
      }),
    ).toEqual({
      baseUrl: "https://gw.example.com",
      apiKey: "chave",
      accountId: "acc-1",
      createPaymentPath: "/v1/payments",
      environment: "production",
    });
    expect(isSpecializedProvider("pagbank")).toBe(true);
    expect(isSpecializedProvider("meu_gateway")).toBe(false);
    expect(GENERIC_CREDENTIAL_FIELDS.map((f) => f.key)).toContain("baseUrl");
  });
});
