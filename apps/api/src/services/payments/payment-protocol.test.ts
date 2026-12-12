// language: TS, file: apps/api/src/services/payments/payment-protocol.test.ts, target: vitest
/**
 * Protocolo dos provedores — o que a assinatura e o parser realmente dizem.
 *
 * Este arquivo trava o comportamento que era o defeito:
 *   - assinatura incompatível com o protocolo de cada provedor;
 *   - evento desconhecido virar "aprovado";
 *   - captura devolver "aprovado" em qualquer resposta 2xx.
 *
 * Nenhuma chamada de rede: o `fetch` é substituído por um fake local que
 * devolve a resposta que o provedor devolveria (documentada nos comentários).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import { MercadoPagoAdapter } from "./mercadopago.js";
import { PagBankAdapter } from "./pagbank.js";
import { CieloAdapter } from "./cielo.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** Fake de rede: devolve o JSON configurado, sem tocar a internet. */
function fakeFetch(payload: unknown, status = 200): void {
  globalThis.fetch = vi.fn(async () =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { "content-type": "application/json" },
    }),
  ) as unknown as typeof fetch;
}

describe("Mercado Pago — assinatura do manifesto oficial", () => {
  const secret = "segredo-do-webhook-mp";
  const adapter = new MercadoPagoAdapter("access-token", secret);

  function signed(overrides: { ts?: string; dataId?: string; requestId?: string; body?: string } = {}) {
    const ts = overrides.ts ?? "1704908010";
    const dataId = (overrides.dataId ?? "1234567890").toLowerCase();
    const requestId = overrides.requestId ?? "req-abc-123";
    const body = overrides.body ?? JSON.stringify({ type: "payment", data: { id: dataId } });
    const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`;
    const v1 = crypto.createHmac("sha256", secret).update(manifest).digest("hex");
    return {
      body,
      signature: `ts=${ts},v1=${v1}`,
      context: {
        headers: { "x-request-id": requestId },
        query: { "data.id": dataId, id: "999", type: "payment" },
      },
    };
  }

  it("assinatura válida (manifesto id/request-id/ts) é aceita", () => {
    const { body, signature, context } = signed();
    expect(adapter.verifyWebhookSignature(body, signature, context)).toBe(true);
  });

  it("manifesto com request-id diferente é recusado", () => {
    const { body, signature, context } = signed();
    const adulterado = {
      ...context,
      headers: { "x-request-id": "req-adulterado" },
    };
    expect(adapter.verifyWebhookSignature(body, signature, adulterado)).toBe(false);
  });

  it("data.id divergente da query é recusado", () => {
    const { body, signature, context } = signed();
    const adulterado = { ...context, query: { ...context.query, "data.id": "999999" } };
    expect(adapter.verifyWebhookSignature(body, signature, adulterado)).toBe(false);
  });

  it("sem segredo de webhook configurado, NENHUMA notificação é autêntica", () => {
    const semSegredo = new MercadoPagoAdapter("access-token", "");
    const { body, signature, context } = signed();
    expect(semSegredo.verifyWebhookSignature(body, signature, context)).toBe(false);
  });

  it("x-hash divergente do corpo é recusado", () => {
    const { body, signature, context } = signed();
    const adulterado = { ...context, headers: { ...context.headers, "x-hash": "a".repeat(64) } };
    expect(adapter.verifyWebhookSignature(body, signature, adulterado)).toBe(false);
  });

  it("x-hash correto é aceito", () => {
    const { body, signature, context } = signed();
    const hash = crypto.createHash("sha256").update(body).digest("hex");
    const comHash = { ...context, headers: { ...context.headers, "x-hash": hash } };
    expect(adapter.verifyWebhookSignature(body, signature, comHash)).toBe(true);
  });

  it("assinatura ausente é recusada", () => {
    const { body, context } = signed();
    expect(adapter.verifyWebhookSignature(body, undefined, context)).toBe(false);
  });
});

describe("Mercado Pago — parser fail-closed", () => {
  const adapter = new MercadoPagoAdapter("token", "segredo");

  it("status approved vira payment.approved com valor, moeda e referência", () => {
    const raw = JSON.stringify({
      type: "payment",
      action: "payment.updated",
      data: {
        id: "999888",
        status: "approved",
        transaction_amount: 123.45,
        currency_id: "BRL",
        external_reference: "pedido-123",
      },
    });
    const event = adapter.parseWebhook(raw);
    expect(event.type).toBe("payment.approved");
    expect(event.providerTransactionId).toBe("999888");
    expect(event.amountCents).toBe(12345);
    expect(event.currency).toBe("BRL");
    expect(event.externalReference).toBe("pedido-123");
  });

  it("status rejected vira payment.recused", () => {
    const event = adapter.parseWebhook(JSON.stringify({ type: "payment", data: { id: "1", status: "rejected" } }));
    expect(event.type).toBe("payment.recused");
  });

  it("status cancelled vira payment.expired", () => {
    const event = adapter.parseWebhook(JSON.stringify({ type: "payment", data: { id: "1", status: "cancelled" } }));
    expect(event.type).toBe("payment.expired");
  });

  it("status refunded vira payment.refunded", () => {
    const event = adapter.parseWebhook(JSON.stringify({ type: "payment", data: { id: "1", status: "refunded" } }));
    expect(event.type).toBe("payment.refunded");
  });

  it("status autorizado vira payment.pending (nãoapprove)", () => {
    const event = adapter.parseWebhook(JSON.stringify({ type: "payment", data: { id: "1", status: "authorized" } }));
    expect(event.type).toBe("payment.pending");
  });

  it("tipo de notificação desconhecido é ERRO (nunca payment.approved)", () => {
    expect(() =>
      adapter.parseWebhook(JSON.stringify({ type: "subscription", data: { id: "1", status: "approved" } })),
    ).toThrow(/não suportada/i);
  });

  it("status de pagamento desconhecido é ERRO (nunca payment.approved)", () => {
    expect(() =>
      adapter.parseWebhook(JSON.stringify({ type: "payment", data: { id: "1", status: "status_inventado" } })),
    ).toThrow(/desconhecido/i);
  });

  it("notificação sem status é ERRO", () => {
    expect(() => adapter.parseWebhook(JSON.stringify({ type: "payment", data: { id: "1" } }))).toThrow();
  });

  it("chargeback vira chargeback.received", () => {
    const event = adapter.parseWebhook(JSON.stringify({ type: "chargeback", data: { id: "77" } }));
    expect(event.type).toBe("chargeback.received");
    expect(event.disputeId).toBe("77");
  });
});

describe("Mercado Pago — captura só aprova com confirmação do provedor", () => {
  const adapter = new MercadoPagoAdapter("token", "segredo");

  it("status approved na captura → aprovado", async () => {
    fakeFetch({ status: "approved" });
    expect(await adapter.capture("tx", 1000)).toEqual({ status: "aprovado", amountCents: 1000 });
  });

  it("status in_process na captura → pendente (NUNCA aprovado)", async () => {
    fakeFetch({ status: "in_process" });
    expect(await adapter.capture("tx", 1000)).toEqual({ status: "pendente", amountCents: 1000 });
  });

  it("status failed na captura → recusado", async () => {
    fakeFetch({ status: "failed" });
    expect(await adapter.capture("tx", 1000)).toEqual({ status: "recusado", amountCents: 1000 });
  });

  it("resposta 2xx SEM status → pendente (o defeito antigo: qualquer 2xx = aprovado)", async () => {
    fakeFetch({});
    expect(await adapter.capture("tx", 1000)).toEqual({ status: "pendente", amountCents: 1000 });
  });
});

describe("Mercado Pago — queryPayment (fonte da verdade p/ webhook-events)", () => {
  const adapter = new MercadoPagoAdapter("token", "segredo");

  it("status approved → aprovado, com valor em centavos e moeda", async () => {
    fakeFetch({ id: "999888", status: "approved", transaction_amount: 123.45, currency_id: "BRL" });
    const remote = await adapter.queryPayment?.("999888");
    expect(remote).toMatchObject({ status: "aprovado", amountCents: 12345, currency: "BRL" });
  });

  it("status pending/in_process → pendente (nunca aprovado); rejected → recusado", async () => {
    fakeFetch({ id: "1", status: "in_process", transaction_amount: 10, currency_id: "BRL" });
    expect((await adapter.queryPayment?.("1"))?.status).toBe("pendente");
    fakeFetch({ id: "2", status: "rejected", transaction_amount: 10, currency_id: "BRL" });
    expect((await adapter.queryPayment?.("2"))?.status).toBe("recusado");
  });

  it("404 do provedor é EXCEÇÃO (contrato queryPayment), não null", async () => {
    fakeFetch({ message: "not found" }, 404);
    await expect(adapter.queryPayment?.("inexistente")).rejects.toThrow(/404/);
  });

  it("createPayment PIX sem id na resposta é ERRO (nada de id 'undefined')", async () => {
    fakeFetch({ status: "pending" });
    await expect(
      adapter.createPayment({
        orderId: "pedido-1",
        amountCents: 1000,
        method: "pix",
        customer: { name: "C", email: "c@t.local" },
      }),
    ).rejects.toThrow(/identificador da transação/);
  });

  it("parseWebhook de pagamento SEM id é ERRO (eventId vazio colidiria)", () => {
    expect(() =>
      adapter.parseWebhook(JSON.stringify({ type: "payment", data: { status: "approved" } })),
    ).toThrow(/identificador/);
  });

  it("requisições saem com timeout (AbortSignal) — provedor travado não pendura o checkout", async () => {
    const fn = vi.fn(async () => new Response(JSON.stringify({ status: "approved" }), { status: 200 }));
    globalThis.fetch = fn as unknown as typeof fetch;
    await adapter.capture("tx", 1000);
    const calls = fn.mock.calls as unknown as Array<[string, RequestInit | undefined]>;
    expect(calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("PagBank — assinatura sha256({token}-{payload})", () => {
  const token = "token-da-conta-pagbank";
  const adapter = new PagBankAdapter(token);

  it("assinatura no formato oficial é aceita", () => {
    const body = JSON.stringify({ id: "ORDE_1", charges: [{ id: "CHAR_1", status: "PAID" }] });
    const assinatura = crypto.createHash("sha256").update(`${token}-${body}`, "utf8").digest("hex");
    expect(adapter.verifyWebhookSignature(body, assinatura)).toBe(true);
  });

  it("assinatura no formato antigo (HMAC re-hexado) é recusada", () => {
    const body = JSON.stringify({ id: "ORDE_1" });
    const hmac = crypto.createHmac("sha256", token).update(body).digest("hex");
    const reHexado = Buffer.from(hmac, "utf8").toString("hex");
    expect(adapter.verifyWebhookSignature(body, reHexado)).toBe(false);
  });

  it("payload adulterado é recusado", () => {
    const body = JSON.stringify({ id: "ORDE_1" });
    const assinatura = crypto.createHash("sha256").update(`${token}-${body}`, "utf8").digest("hex");
    expect(adapter.verifyWebhookSignature(JSON.stringify({ id: "ORDE_2" }), assinatura)).toBe(false);
  });

  it("assinatura ausente é recusada", () => {
    expect(adapter.verifyWebhookSignature("{}", undefined)).toBe(false);
  });
});

describe("PagBank — parser fail-closed", () => {
  const adapter = new PagBankAdapter("token");

  function pedido(status: string) {
    return JSON.stringify({
      id: "ORDE_123",
      reference_id: "pedido-abc",
      charges: [{ id: "CHAR_1", status, amount: { value: 5000, currency: "BRL" } }],
    });
  }

  it("PAID vira payment.approved com valor e referência", () => {
    const event = adapter.parseWebhook(pedido("PAID"));
    expect(event.type).toBe("payment.approved");
    expect(event.providerTransactionId).toBe("ORDE_123");
    expect(event.amountCents).toBe(5000);
    expect(event.currency).toBe("BRL");
    expect(event.externalReference).toBe("pedido-abc");
  });

  it("DECLINED vira payment.recused", () => {
    expect(adapter.parseWebhook(pedido("DECLINED")).type).toBe("payment.recused");
  });

  it("CANCELED vira payment.expired", () => {
    expect(adapter.parseWebhook(pedido("CANCELED")).type).toBe("payment.expired");
  });

  it("IN_ANALYSIS vira payment.pending", () => {
    expect(adapter.parseWebhook(pedido("IN_ANALYSIS")).type).toBe("payment.pending");
  });

  it("status desconhecido é ERRO", () => {
    expect(() => adapter.parseWebhook(pedido("STATUS_INVENTADO"))).toThrow(/desconhecido/i);
  });

  it("notificação no formato de COBRANÇA (CHAR_*) é ERRO — não é o pedido", () => {
    expect(() =>
      adapter.parseWebhook(JSON.stringify({ id: "CHAR_1", status: "PAID", amount: { value: 10 } })),
    ).toThrow(/COBRANÇA/i);
  });

  it("evento pós-transacional form-urlencoded é ERRO (exige consulta à API)", () => {
    expect(() =>
      adapter.parseWebhook("notificationCode=093C100E7FA87FA8C0B664B79F8359773B96&notificationType=transaction"),
    ).toThrow(/notificações/i);
  });
});

describe("PagBank — captura só aprova com PAID explícito", () => {
  const adapter = new PagBankAdapter("token");

  it("charges[0].status PAID → aprovado", async () => {
    fakeFetch({ id: "ORDE_1", charges: [{ status: "PAID" }] });
    expect(await adapter.capture("ORDE_1", 5000)).toEqual({ status: "aprovado", amountCents: 5000 });
  });

  it("charges[0].status AUTHORIZED → autorizado (captura não confirmada)", async () => {
    fakeFetch({ id: "ORDE_1", charges: [{ status: "AUTHORIZED" }] });
    expect(await adapter.capture("ORDE_1", 5000)).toEqual({ status: "autorizado", amountCents: 5000 });
  });

  it("charges[0].status DECLINED → recusado", async () => {
    fakeFetch({ id: "ORDE_1", charges: [{ status: "DECLINED" }] });
    expect(await adapter.capture("ORDE_1", 5000)).toEqual({ status: "recusado", amountCents: 5000 });
  });

  it("resposta sem status → pendente (nunca aprovado)", async () => {
    fakeFetch({ id: "ORDE_1" });
    expect(await adapter.capture("ORDE_1", 5000)).toEqual({ status: "pendente", amountCents: 5000 });
  });
});

describe("PagBank — queryPayment (fonte da verdade p/ webhook-events)", () => {
  const adapter = new PagBankAdapter("token");

  it("charges[0].status PAID → aprovado, com valor e moeda", async () => {
    fakeFetch({ id: "ORDE_1", charges: [{ id: "CHAR_1", status: "PAID", amount: { value: 5000, currency: "BRL" } }] });
    const remote = await adapter.queryPayment?.("ORDE_1");
    expect(remote).toMatchObject({ status: "aprovado", amountCents: 5000, currency: "BRL" });
  });

  it("DECLINED → recusado; IN_ANALYSIS/desconhecido → pendente (nunca aprovado)", async () => {
    fakeFetch({ id: "ORDE_2", charges: [{ status: "DECLINED", amount: { value: 5000, currency: "BRL" } }] });
    expect((await adapter.queryPayment?.("ORDE_2"))?.status).toBe("recusado");
    fakeFetch({ id: "ORDE_3", charges: [{ status: "IN_ANALYSIS", amount: { value: 5000, currency: "BRL" } }] });
    expect((await adapter.queryPayment?.("ORDE_3"))?.status).toBe("pendente");
  });

  it("createPayment PIX sem id na resposta é ERRO", async () => {
    fakeFetch({ qr_codes: [{ id: "qr", content: "pix" }] });
    await expect(
      adapter.createPayment({
        orderId: "pedido-1",
        amountCents: 5000,
        method: "pix",
        customer: { name: "C", email: "c@t.local" },
      }),
    ).rejects.toThrow(/identificador da transação/);
  });

  it("parseWebhook com cobrança sem nenhum id é ERRO (eventId vazio colidiria)", () => {
    expect(() =>
      adapter.parseWebhook(JSON.stringify({ charges: [{ status: "PAID", amount: { value: 5000, currency: "BRL" } }] })),
    ).toThrow(/identificador/);
  });
});

describe("Cielo — createPayment sem PaymentId é ERRO", () => {
  it("resposta sem PaymentId não vira transação de id vazio", async () => {
    fakeFetch({ Status: 1, Amount: 5000 });
    const adapter = new CieloAdapter("merchant-id", "merchant-key", "sandbox");
    await expect(
      adapter.createPayment({
        orderId: "pedido-1",
        amountCents: 5000,
        method: "cartao",
        cardToken: "tok",
        customer: { name: "C", email: "c@t.local" },
      }),
    ).rejects.toThrow(/identificador da transação/);
  });
});

describe("Cielo — autenticação por headers estáticos", () => {
  const adapter = new CieloAdapter("merchant-id", "merchant-key", "sandbox");

  it("headers corretos são aceitos", () => {
    const ok = adapter.verifyWebhookSignature("{}", undefined, {
      headers: { "x-cielo-merchant-id": "merchant-id", "x-cielo-merchant-key": "merchant-key" },
    });
    expect(ok).toBe(true);
  });

  it("merchant key divergente é recusado", () => {
    const ok = adapter.verifyWebhookSignature("{}", undefined, {
      headers: { "x-cielo-merchant-id": "merchant-id", "x-cielo-merchant-key": "outra-chave" },
    });
    expect(ok).toBe(false);
  });

  it("headers ausentes são recusados", () => {
    expect(adapter.verifyWebhookSignature("{}", undefined, { headers: {} })).toBe(false);
  });
});

describe("Cielo — ChangeType é tipo de mudança, não status", () => {
  const adapter = new CieloAdapter("merchant-id", "merchant-key", "sandbox");

  it("ChangeType 1 (status mudou) vira payment.pending — o status vem do gateway", () => {
    const event = adapter.parseWebhook(JSON.stringify({ PaymentId: "PAY-1", ChangeType: 1 }));
    expect(event.type).toBe("payment.pending");
    expect(event.providerTransactionId).toBe("PAY-1");
  });

  it("ChangeType 7 vira chargeback.received", () => {
    const event = adapter.parseWebhook(JSON.stringify({ PaymentId: "PAY-1", ChangeType: 7 }));
    expect(event.type).toBe("chargeback.received");
  });

  it("ChangeType 5 (estorno negado) vira chargeback.resolved", () => {
    const event = adapter.parseWebhook(JSON.stringify({ PaymentId: "PAY-1", ChangeType: 5 }));
    expect(event.type).toBe("chargeback.resolved");
  });

  it("ChangeType 25 vira payment.refunded", () => {
    const event = adapter.parseWebhook(JSON.stringify({ PaymentId: "PAY-1", ChangeType: 25 }));
    expect(event.type).toBe("payment.refunded");
  });

  it("ChangeType sem desfecho financeiro (2 = recorrência criada) é ERRO", () => {
    expect(() => adapter.parseWebhook(JSON.stringify({ PaymentId: "PAY-1", ChangeType: 2 }))).toThrow(
      /não suportado/i,
    );
  });

  it("ChangeType desconhecido é ERRO", () => {
    expect(() => adapter.parseWebhook(JSON.stringify({ PaymentId: "PAY-1", ChangeType: 99 }))).toThrow();
  });
});

describe("Cielo — status da transação", () => {
  const adapter = new CieloAdapter("merchant-id", "merchant-key", "sandbox");

  it("API 3.0: Status 4 = transação concluída → aprovado", async () => {
    fakeFetch({ PaymentId: "PAY-1", Status: 4, Amount: 5000 });
    expect(await adapter.capture("PAY-1", 5000)).toEqual({ status: "aprovado", amountCents: 5000 });
  });

  it("API 3.0: Status 2 = autorizado (análise concluída) → NÃO aprovado", async () => {
    fakeFetch({ PaymentId: "PAY-1", Status: 2, Amount: 5000 });
    expect(await adapter.capture("PAY-1", 5000)).toEqual({ status: "autorizado", amountCents: 5000 });
  });

  it("Gateway novo: Payment.Status 2 = PaymentConfirmed → aprovado", async () => {
    fakeFetch({ PaymentId: "PAY-1", Payment: { Status: 2, Amount: 5000 } });
    expect(await adapter.capture("PAY-1", 5000)).toEqual({ status: "aprovado", amountCents: 5000 });
  });

  it("API 3.0: Status 3 = negado → recusado", async () => {
    fakeFetch({ PaymentId: "PAY-1", Status: 3 });
    expect(await adapter.capture("PAY-1", 5000)).toEqual({ status: "recusado", amountCents: 5000 });
  });

  it("status desconhecido → pendente (nunca aprovado)", async () => {
    fakeFetch({ PaymentId: "PAY-1", Status: 99 });
    expect(await adapter.capture("PAY-1", 5000)).toEqual({ status: "pendente", amountCents: 5000 });
  });

  it("queryPayment devolve o status e o valor da transação", async () => {
    fakeFetch({ PaymentId: "PAY-1", Status: 4, Amount: 5000 });
    const remote = await adapter.queryPayment("PAY-1");
    expect(remote.status).toBe("aprovado");
    expect(remote.amountCents).toBe(5000);
    expect(remote.currency).toBe("BRL");
  });

  it("resposta sem status reconhecível na consulta → erro (não inventa estado)", async () => {
    fakeFetch({ PaymentId: "PAY-1" });
    await expect(adapter.queryPayment("PAY-1")).rejects.toThrow(/status/i);
  });
});
