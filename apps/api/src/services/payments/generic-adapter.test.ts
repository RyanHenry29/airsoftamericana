// language: TS, file: apps/api/src/services/payments/generic-adapter.test.ts, target: vitest
// Adapter genérico (PAG-01): mapeamento de status, 404 como exceção no
// queryPayment, assinatura HMAC tolerante a tamanho/prefixo e fail-closed
// de supportsMethod. fetch mockado — nenhuma rede real.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import crypto from "node:crypto";
import { GenericPaymentAdapter } from "./generic-adapter.js";

const CONFIG = {
  baseUrl: "https://gw.example.test",
  apiKey: "gw-key",
  supportedMethods: ["pix", "cartao"],
  createPaymentPath: "/v1/payments",
  capturePath: "/v1/payments/{id}/capture",
  refundPath: "/v1/payments/{id}/refund",
  queryPath: "/v1/payments/{id}",
};

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GenericPaymentAdapter", () => {
  it("supportsMethod: só os métodos configurados; sem lista, nenhum (fail-closed)", () => {
    const adapter = new GenericPaymentAdapter("gw", { ...CONFIG });
    expect(adapter.supportsMethod("pix")).toBe(true);
    expect(adapter.supportsMethod("boleto")).toBe(false);

    const bare = new GenericPaymentAdapter("gw", { baseUrl: CONFIG.baseUrl, apiKey: CONFIG.apiKey });
    expect(bare.supportsMethod("pix")).toBe(false);
  });

  it("createPayment PIX: monta POST no path configurado e mapeia status", async () => {
    const fetchFn = mockFetch(200, { id: "tx-1", status: "waiting" });
    const adapter = new GenericPaymentAdapter("gw", { ...CONFIG });
    const result = await adapter.createPayment({
      orderId: "order-1",
      amountCents: 2590,
      method: "pix",
      customer: { name: "Cliente", email: "c@t.local" },
    });
    expect(result.providerTransactionId).toBe("tx-1");
    expect(result.status).toBe("pendente");

    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://gw.example.test/v1/payments");
    expect(init.method).toBe("POST");
    const sent = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(sent.payment_method).toBe("PIX");
    expect(sent.order_id).toBe("order-1");
    // Valor exato: nada de arredondar 25,90 para 26.
    expect(sent.amount).toBe(25.9);
    expect(sent.amount_cents).toBe(2590);
  });

  it("createPayment: status 'paid' do provedor vira aprovado", async () => {
    mockFetch(200, { id: "tx-2", status: "paid" });
    const adapter = new GenericPaymentAdapter("gw", { ...CONFIG });
    const result = await adapter.createPayment({
      orderId: "order-2",
      amountCents: 2500,
      method: "pix",
      customer: { name: "Cliente", email: "c@t.local" },
    });
    expect(result.status).toBe("aprovado");
  });

  it("queryPayment: 404 vira exceção (contrato da interface), não null", async () => {
    mockFetch(404, { message: "not found" });
    const adapter = new GenericPaymentAdapter("gw", { ...CONFIG });
    await expect(adapter.queryPayment("tx-missing")).rejects.toThrow(/não encontrado/);
  });

  it("verifyWebhookSignature: HMAC correto confere; tamanho errado não explode", () => {
    const adapter = new GenericPaymentAdapter("gw", { ...CONFIG, webhookSecret: "wh-secret" });
    const body = JSON.stringify({ id: "evt-1" });
    const good = crypto.createHmac("sha256", "wh-secret").update(body).digest("hex");
    expect(adapter.verifyWebhookSignature(body, good)).toBe(true);
    expect(adapter.verifyWebhookSignature(body, `sha256=${good}`)).toBe(true);
    expect(adapter.verifyWebhookSignature(body, "curta")).toBe(false);
    expect(adapter.verifyWebhookSignature(body, undefined)).toBe(false);
  });

  it("refund: só 'estornado' mapeado vira estornado; resto é recusado", async () => {
    mockFetch(200, { id: "rf-1", status: "refunded" });
    const adapter = new GenericPaymentAdapter("gw", { ...CONFIG });
    const ok = await adapter.refund("tx-1", 2500);
    expect(ok.status).toBe("estornado");

    mockFetch(200, { id: "rf-2", status: "paid" });
    const notRefunded = await adapter.refund("tx-1", 2500);
    expect(notRefunded.status).toBe("recusado");
  });

  it("parseWebhook: extrai id, transação e valor em centavos", () => {
    const adapter = new GenericPaymentAdapter("gw", { ...CONFIG });
    const event = adapter.parseWebhook(
      JSON.stringify({ id: "evt-9", providerTransactionId: "tx-9", amount: 10.5, currency: "BRL" }),
    );
    expect(event.eventId).toBe("evt-9");
    expect(event.providerTransactionId).toBe("tx-9");
    expect(event.amountCents).toBe(1050);
    expect(event.currency).toBe("BRL");
  });
});
