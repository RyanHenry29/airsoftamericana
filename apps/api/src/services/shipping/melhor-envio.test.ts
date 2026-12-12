// language: TS, file: apps/api/src/services/shipping/melhor-envio.test.ts, target: vitest
// Cliente do Melhor Envio: assinatura do webhook, parsing do evento e
// cotação com fetch injetado — nenhum teste toca a rede.
import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import {
  MELHOR_ENVIO_PROVIDER,
  MelhorEnvioNotConfiguredError,
  melhorEnvioEventId,
  melhorEnvioFromConfig,
  mapMelhorEnvioEvent,
  parseMelhorEnvioWebhook,
  parseQuoteResponse,
  parseTrackingResponse,
  quoteShipment,
  verifyMelhorEnvioSignature,
  type FetchLike,
} from "./melhor-envio.js";

const SECRET = "me-test-secret";

function sign(rawBody: string, secret = SECRET): string {
  return crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
}

describe("assinatura do webhook (X-ME-Signature, HMAC-SHA256)", () => {
  const body = JSON.stringify({ event: "order.posted", data: { id: "abc-123" } });

  it("aceita assinatura base64 válida", () => {
    expect(verifyMelhorEnvioSignature(SECRET, body, sign(body))).toBe(true);
  });

  it("aceita assinatura hex válida", () => {
    const hex = crypto.createHmac("sha256", SECRET).update(body, "utf8").digest("hex");
    expect(verifyMelhorEnvioSignature(SECRET, body, hex)).toBe(true);
  });

  it("rejeita assinatura com secret errado", () => {
    expect(verifyMelhorEnvioSignature(SECRET, body, sign(body, "outro-secret"))).toBe(false);
  });

  it("rejeita assinatura forjada com corpo adulterado", () => {
    const signature = sign(body);
    const tampered = body.replace("abc-123", "abc-999");
    expect(verifyMelhorEnvioSignature(SECRET, tampered, signature)).toBe(false);
  });

  it("rejeita assinatura ausente ou vazia", () => {
    expect(verifyMelhorEnvioSignature(SECRET, body, undefined)).toBe(false);
    expect(verifyMelhorEnvioSignature(SECRET, body, "")).toBe(false);
  });

  it("rejeita quando o secret não está configurado", () => {
    expect(verifyMelhorEnvioSignature("", body, sign(body))).toBe(false);
  });
});

describe("parseMelhorEnvioWebhook", () => {
  it("extrai evento e dados do envelope", () => {
    const parsed = parseMelhorEnvioWebhook(JSON.stringify({
      event: "order.posted",
      data: {
        id: "etiqueta-1",
        protocol: "ORD-2026",
        status: "posted",
        tracking: "AA123BR",
        tracking_url: "https://melhorrastreio.com.br/rastreio/AA123BR",
        posted_at: "2026-12-10T10:00:00-03:00",
      },
    }));
    expect(parsed.event).toBe("order.posted");
    expect(parsed.data.id).toBe("etiqueta-1");
    expect(parsed.data.tracking).toBe("AA123BR");
    expect(parsed.data.postedAt).toBe("2026-12-10T10:00:00-03:00");
  });

  it("rejeita corpo que não é JSON", () => {
    expect(() => parseMelhorEnvioWebhook("not-json")).toThrow();
  });

  it("rejeita envelope sem data.id", () => {
    expect(() => parseMelhorEnvioWebhook(JSON.stringify({ event: "order.posted", data: {} }))).toThrow();
    expect(() => parseMelhorEnvioWebhook(JSON.stringify({ data: { id: "x" } }))).toThrow();
  });
});

describe("melhorEnvioEventId — idempotência", () => {
  it("mesmo corpo → mesmo id; corpo diferente → id diferente", () => {
    const a = JSON.stringify({ event: "order.posted", data: { id: "x" } });
    const b = JSON.stringify({ event: "order.delivered", data: { id: "x" } });
    expect(melhorEnvioEventId(a)).toBe(melhorEnvioEventId(a));
    expect(melhorEnvioEventId(a)).not.toBe(melhorEnvioEventId(b));
    expect(melhorEnvioEventId(a)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("mapMelhorEnvioEvent", () => {
  it("mapeia os eventos do ciclo de vida", () => {
    expect(mapMelhorEnvioEvent("order.created").status).toBe("criada");
    expect(mapMelhorEnvioEvent("order.released").status).toBe("paga");
    expect(mapMelhorEnvioEvent("order.generated").status).toBe("gerada");
    expect(mapMelhorEnvioEvent("order.posted").status).toBe("postada");
    expect(mapMelhorEnvioEvent("order.delivered").status).toBe("entregue");
    expect(mapMelhorEnvioEvent("order.cancelled").status).toBe("cancelada");
    expect(mapMelhorEnvioEvent("order.undelivered").status).toBe("nao_entregue");
  });

  it("evento desconhecido vira status seguro e legível", () => {
    const mapped = mapMelhorEnvioEvent("order.something_new");
    expect(mapped.status).toBe("something_new");
    expect(mapped.description).toContain("something_new");
  });
});

describe("quoteShipment (fetch injetado)", () => {
  const runtime = melhorEnvioFromConfig({ MELHOR_ENVIO_ENV: "sandbox", MELHOR_ENVIO_TOKEN: "tok", MELHOR_ENVIO_USER_AGENT: "TestUA" })!;

  it("converte custom_price para centavos e prefere custom_delivery_time", async () => {
    const fetchImpl: FetchLike = async (url, init) => {
      expect(url).toBe("https://sandbox.melhorenvio.com.br/api/v2/me/shipment/calculate");
      expect(init?.method).toBe("POST");
      const body = JSON.parse(String(init?.body));
      expect(body.volumes).toHaveLength(1);
      expect(body.products).toBeUndefined();
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify([
            { id: 1, name: "PAC", company: { name: "Correios" }, price: "30.00", custom_price: "25.90", delivery_time: 8, custom_delivery_time: 6 },
            { id: 2, name: "SEDEX", company: { name: "Correios" }, price: "50.00", custom_price: "49.90", delivery_time: 3, custom_delivery_time: 2 },
            { id: 3, name: "Modalidade indisponível", error: "Serviço indisponível para o CEP" },
          ]),
      };
    };
    const options = await quoteShipment(runtime, {
      fromPostalCode: "13466-060",
      toPostalCode: "01018-000",
      volumes: [{ width: 30, height: 20, length: 40, weight: 1.5, insurance: 150 }],
    }, fetchImpl);
    expect(options).toHaveLength(3);
    expect(options[0]).toMatchObject({ id: 1, name: "PAC", company: "Correios", priceCents: 2590, deliveryDays: 6, error: null });
    expect(options[2]!.error).toContain("indisponível");
  });

  it("exige products OU volumes, exatamente um", async () => {
    await expect(
      quoteShipment(runtime, { fromPostalCode: "13466060", toPostalCode: "01018000" }, async () => {
        throw new Error("não deveria chamar a rede");
      }),
    ).rejects.toThrow(/products OU volumes/);
  });

  it("erro HTTP vira MelhorEnvioApiError com status", async () => {
    const fetchImpl: FetchLike = async () => ({ ok: false, status: 422, text: async () => JSON.stringify({ message: "CEP inválido" }) });
    await expect(
      quoteShipment(runtime, { fromPostalCode: "13466060", toPostalCode: "01018000", volumes: [{ width: 10, height: 10, length: 10, weight: 0.5, insurance: 10 }] }, fetchImpl),
    ).rejects.toMatchObject({ name: "MelhorEnvioApiError", status: 422 });
  });
});

describe("parseQuoteResponse / parseTrackingResponse", () => {
  it("payload não-array de cotação vira lista vazia", () => {
    expect(parseQuoteResponse({ erro: true })).toEqual([]);
  });

  it("tracking: array direto, objeto indexado e lixo", () => {
    expect(parseTrackingResponse([{ id: "a", status: "posted", tracking: "AA1" }])).toEqual([
      { id: "a", status: "posted", tracking: "AA1", trackingUrl: null, protocol: null },
    ]);
    expect(parseTrackingResponse({ data: [{ id: "b", status: "delivered" }] })).toHaveLength(1);
    expect(parseTrackingResponse("lixo")).toEqual([]);
  });
});

describe("melhorEnvioFromConfig", () => {
  it("sem token devolve null (integração desligada)", () => {
    expect(melhorEnvioFromConfig({ MELHOR_ENVIO_ENV: "sandbox", MELHOR_ENVIO_TOKEN: "", MELHOR_ENVIO_USER_AGENT: "" })).toBeNull();
  });

  it("sandbox é o padrão e usa a base certa", () => {
    const cfg = melhorEnvioFromConfig({ MELHOR_ENVIO_ENV: "sandbox", MELHOR_ENVIO_TOKEN: "tok", MELHOR_ENVIO_USER_AGENT: "Loja (x@y.z)" })!;
    expect(cfg.baseUrl).toBe("https://sandbox.melhorenvio.com.br");
    expect(cfg.userAgent).toBe("Loja (x@y.z)");
  });

  it("erro de não-configuração nomeia só o TOKEN (CLIENT_ID/SECRET sozinhos não autenticam)", () => {
    const err = new MelhorEnvioNotConfiguredError();
    expect(err.message).toContain("MELHOR_ENVIO_TOKEN");
    expect(err.message).toContain("sozinhos não autenticam");
  });

  it("provider constante estável", () => {
    expect(MELHOR_ENVIO_PROVIDER).toBe("melhor_envio");
  });
});
