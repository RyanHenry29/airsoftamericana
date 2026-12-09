// language: TS, file: apps/api/src/services/payments/payment-maintenance.integration.test.ts, target: vitest + PGlite
/**
 * Integração da camada de recuperação de pagamentos (`payment_maintenance`).
 *
 * Cobre o caminho COMPLETO do evento de pagamento: HTTP (app.inject) →
 * `payment_events` → fila de recuperação (claim/lease/backoff/dead-letter) →
 * estado do pagamento e do pedido → divergência com o provedor.
 *
 * SEM REDE — NENHUM gateway real é chamado, nenhuma sandbox externa, nenhum
 * pagamento real:
 *  - o gateway dos cenários de checkout/webhook é o `SandboxAdapter`
 *    (in-memory, rotulado como sandbox);
 *  - os cenários que exigem uma resposta que o sandbox não modela usam um
 *    FAKE LOCAL declarado neste arquivo (in-memory, determinístico, sem
 *    qualquer requisição HTTP).
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import crypto from "node:crypto";
import fastify, { type FastifyInstance } from "fastify";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "../../db/index.js";
import { migrate } from "../../db/migrate.js";
import { handleCheckout } from "../checkout.js";
import { recoverPendingEvents, repairPartialApplications } from "./webhook-events.js";
import { registerWebhookRoutes } from "../../routes/webhooks.js";
import {
  registerAdapter,
  type CaptureResult,
  type CreatePaymentInput,
  type CreatePaymentResult,
  type NormalizedWebhookEvent,
  type PaymentAdapter,
  type QueryPaymentResult,
  type RefundResult,
} from "./types.js";
import { resetSandboxCharges } from "./sandbox.js";
import { encryptSecret } from "../../lib/crypto.js";
import type { CheckoutInput } from "@airsoft/shared";

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const SANDBOX_SECRET = "sandbox-secret";

let db: Db;
let app: FastifyInstance;

async function clearTables() {
  await db.execute(sql`DELETE FROM "payment_events"`).catch(() => {});
  await db.execute(sql`DELETE FROM "idempotency_keys"`).catch(() => {});
  await db.execute(sql`DELETE FROM "chargebacks"`).catch(() => {});
  await db.execute(sql`DELETE FROM "payments"`).catch(() => {});
  await db.execute(sql`DELETE FROM "order_status_history"`).catch(() => {});
  await db.execute(sql`DELETE FROM "order_items"`).catch(() => {});
  await db.execute(sql`DELETE FROM "orders"`).catch(() => {});
  await db.execute(sql`DELETE FROM "inventory_movements"`).catch(() => {});
  await db.execute(sql`DELETE FROM "inventory"`).catch(() => {});
  await db.execute(sql`DELETE FROM "product_variants"`).catch(() => {});
  await db.execute(sql`DELETE FROM "products"`).catch(() => {});
  await db.execute(sql`DELETE FROM "gateway_configs"`).catch(() => {});
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
  app = fastify({ logger: false });
  // A rota recebe o `db` por parâmetro (não há middleware que dependa da
  // decoração da instância) — evita o `decorate` com o tipo unión do banco.
  await registerWebhookRoutes(app, db);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
});

beforeEach(async () => {
  await clearTables();
  resetSandboxCharges();
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function address() {
  return {
    recipient: "Cliente Teste",
    zip: "13000000",
    street: "Rua Teste",
    number: "100",
    complement: "",
    neighborhood: "Centro",
    city: "Americana",
    state: "SP",
    country: "BR",
  };
}

async function getCustomerId() {
  const email = `manutencao-${RUN}@test.local`;
  const [existing] = await db.select().from(schema.customers).where(eq(schema.customers.email, email));
  if (existing) return existing.id;
  const [inserted] = await db
    .insert(schema.customers)
    .values({
      name: "Cliente Manutenção",
      email,
      passwordHash: "hash",
      cpf: "12345678901",
      phone: "19999999999",
      bornAt: new Date("1990-01-01T00:00:00.000Z"),
      ageVerifiedAt: new Date(),
    })
    .returning();
  return inserted!.id;
}

async function getVariant() {
  let [cat] = await db.select().from(schema.categories).limit(1);
  if (!cat) {
    const inserted = await db
      .insert(schema.categories)
      .values({ name: "Manutenção", slug: `manutencao-${RUN}`, active: true })
      .returning();
    cat = inserted[0]!;
  }
  let [brand] = await db.select().from(schema.brands).limit(1);
  if (!brand) {
    const inserted = await db
      .insert(schema.brands)
      .values({ name: "Manutenção", slug: `manutencao-marca-${RUN}` })
      .returning();
    brand = inserted[0]!;
  }
  const slug = `produto-${RUN}-${Math.random().toString(36).slice(2, 8)}`;
  const [prod] = await db
    .insert(schema.products)
    .values({ name: "Produto Manutenção", slug, categoryId: cat.id, brandId: brand.id, published: true })
    .returning();
  const [variant] = await db
    .insert(schema.productVariants)
    .values({
      productId: prod!.id,
      sku: `SKU-${slug}`.toUpperCase(),
      name: "Produto Manutenção",
      priceCents: 10000,
      active: true,
    })
    .returning();
  await db.insert(schema.inventory).values({
    variantId: variant!.id,
    physical: 10,
    reserved: 0,
    minQuantity: 0,
  });
  return variant!;
}

async function seedSandboxGateway() {
  await db.insert(schema.gatewayConfigs).values({
    id: crypto.randomUUID(),
    provider: "sandbox",
    enabled: true,
    isDefault: true,
    methods: ["pix", "cartao", "boleto"],
    pixDiscountPercent: 0,
  });
}

async function checkout(opts: { method?: "pix" | "cartao"; cardToken?: string } = {}) {
  const customerId = await getCustomerId();
  const variant = await getVariant();
  await seedSandboxGateway();
  const input: CheckoutInput & { cardToken?: string } = {
    items: [{ variantId: variant!.id, quantity: 1 }],
    address: address(),
    paymentMethod: opts.method ?? "pix",
    cardToken: opts.cardToken,
    acceptedTerms: true,
    ageConfirmed: true,
  };
  const created = await handleCheckout(
    db,
    input,
    { customerId, ip: "127.0.0.1", correlationId: crypto.randomUUID() },
  );
  const [payment] = await db.select().from(schema.payments).where(eq(schema.payments.orderId, created.orderId));
  return { orderId: created.orderId, payment: payment! };
}

/** Pedido + pagamento pendente criados DIRETAMENTE (sem gateway real). */
async function createPendingOrderWithPayment(opts: {
  provider: string;
  providerTransactionId: string;
  amountCents: number;
  status?: "pendente" | "aprovado";
}) {
  const customerId = await getCustomerId();
  const orderId = crypto.randomUUID();
  await db.insert(schema.orders).values({
    id: orderId,
    number: `MAN-${orderId.slice(0, 8)}`,
    customerId,
    status: "aguardando_pagamento",
    subtotalCents: opts.amountCents,
    totalCents: opts.amountCents,
    addressJson: address(),
    paymentMethod: "pix",
  });
  const [payment] = await db
    .insert(schema.payments)
    .values({
      id: crypto.randomUUID(),
      orderId,
      provider: opts.provider,
      method: "pix",
      status: opts.status ?? "pendente",
      amountCents: opts.amountCents,
      providerTransactionId: opts.providerTransactionId,
      capturedAt: opts.status === "aprovado" ? new Date() : null,
    })
    .returning();
  return { orderId, payment: payment! };
}

function sandboxSignature(rawBody: string): string {
  return `sha256=${crypto.createHmac("sha256", SANDBOX_SECRET).update(rawBody).digest("hex")}`;
}

async function postWebhook(
  provider: string,
  body: unknown,
  opts: { signature?: string | null } = {},
): Promise<{ statusCode: number; json: () => Record<string, unknown> }> {
  const raw = JSON.stringify(body);
  const signature = opts.signature === undefined ? sandboxSignature(raw) : opts.signature;
  const res = await app.inject({
    method: "POST",
    url: `/api/webhooks/${provider}`,
    headers: {
      "content-type": "application/json",
      ...(signature ? { "x-signature": signature } : {}),
    },
    payload: raw,
  });
  return { statusCode: res.statusCode, json: () => res.json() as Record<string, unknown> };
}

function approvedPayload(payment: { providerTransactionId: string | null; amountCents: number }, id: string) {
  return {
    id,
    type: "payment.approved",
    data: {
      transactionId: payment.providerTransactionId,
      amountCents: payment.amountCents,
      currency: "BRL",
    },
  };
}

async function orderStatus(orderId: string): Promise<string | undefined> {
  const [row] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId));
  return row?.status;
}

async function paymentStatus(paymentId: string): Promise<string | undefined> {
  const [row] = await db.select().from(schema.payments).where(eq(schema.payments.id, paymentId));
  return row?.status;
}

async function countTransitions(orderId: string, toStatus: string): Promise<number> {
  const history = await db.select().from(schema.orderStatusHistory).where(eq(schema.orderStatusHistory.orderId, orderId));
  return history.filter((h) => h.toStatus === toStatus).length;
}

/**
 * FAKE LOCAL de gateway (in-memory, SEM REDE, determinístico). Modela o que
 * o sandbox não expõe: o provedor afirmar um status DEFINITIVO e a
 * capacidade (ou não) de ecoar o identificador da conta no webhook.
 */
class FakeGatewayAdapter implements PaymentAdapter {
  readonly provider: string;
  readonly signatureHeader = "x-signature";
  readonly webhookEchoesAccountId: boolean;
  private readonly remoteStatus: QueryPaymentResult["status"];
  private readonly remoteAmountCents: number | null;

  constructor(
    provider: string,
    remote: { status: QueryPaymentResult["status"]; amountCents: number | null },
    opts: { echoesAccountId?: boolean } = {},
  ) {
    this.provider = provider;
    this.remoteStatus = remote.status;
    this.remoteAmountCents = remote.amountCents;
    this.webhookEchoesAccountId = opts.echoesAccountId ?? false;
  }

  isConfigured(): boolean {
    return true;
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    return { providerTransactionId: `fake_${input.orderId}`, status: "pendente" };
  }

  async capture(): Promise<CaptureResult> {
    return { status: "aprovado", amountCents: 0 };
  }

  async refund(): Promise<RefundResult> {
    return { providerRefundId: "fake_rf", status: "estornado" };
  }

  verifyWebhookSignature(): boolean {
    return true;
  }

  parseWebhook(rawBody: string): NormalizedWebhookEvent {
    const body = JSON.parse(rawBody) as {
      id: string;
      type: string;
      data?: {
        transactionId?: string;
        amountCents?: number;
        currency?: string;
        externalReference?: string;
        accountId?: string;
        disputeId?: string;
        reason?: string;
      };
    };
    const map: Record<string, NormalizedWebhookEvent["type"]> = {
      "payment.approved": "payment.approved",
      "payment.recused": "payment.recused",
      "payment.expired": "payment.expired",
      "payment.refunded": "payment.refunded",
      "chargeback.received": "chargeback.received",
      "chargeback.resolved": "chargeback.resolved",
    };
    const type = map[body.type];
    if (!type) throw new Error(`Evento fake desconhecido: ${body.type}`);
    return {
      eventId: `fake:${body.id}`,
      type,
      providerTransactionId: body.data?.transactionId,
      amountCents: body.data?.amountCents,
      currency: body.data?.currency,
      externalReference: body.data?.externalReference,
      accountId: body.data?.accountId,
      disputeId: body.data?.disputeId,
      disputeReason: body.data?.reason,
      raw: body,
    };
  }

  async queryPayment(): Promise<QueryPaymentResult> {
    return {
      status: this.remoteStatus,
      amountCents: this.remoteAmountCents ?? undefined,
      currency: "BRL",
    };
  }
}

// ---------------------------------------------------------------------------
// 1) Webhook HTTP: assinatura, idempotência e divergência de reentrega
// ---------------------------------------------------------------------------

describe("webhook HTTP (app.inject) — autenticação e idempotência", () => {
  it("assinatura INVÁLIDA → 401 e nenhum efeito (evento não persistido, pagamento e pedido intactos)", async () => {
    const { orderId, payment } = await checkout();

    const res = await postWebhook("sandbox", approvedPayload(payment, "sig-1"), { signature: "sha256=deadbeef" });

    expect(res.statusCode).toBe(401);
    expect(res.json().error).toMatchObject({ code: "invalid_signature" });

    const events = await db.select().from(schema.paymentEvents);
    expect(events.length).toBe(0);
    expect(await paymentStatus(payment.id)).toBe("pendente");
    expect(await orderStatus(orderId)).toBe("aguardando_pagamento");

    const rejected = await db
      .select()
      .from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.action, "payment.event_rejected"), eq(schema.auditLogs.entityId, payment.id)));
    expect(rejected.length).toBe(0);
  });

  it("webhook VÁLIDO → pagamento aprovado e pedido em pagamento_aprovado (uma única transição)", async () => {
    const { orderId, payment } = await checkout();

    const res = await postWebhook("sandbox", approvedPayload(payment, "ok-1"));

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, processed: true });
    expect(await paymentStatus(payment.id)).toBe("aprovado");
    expect(await orderStatus(orderId)).toBe("pagamento_aprovado");
    expect(await countTransitions(orderId, "pagamento_aprovado")).toBe(1);

    const [event] = await db.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.eventId, "sandbox:ok-1"));
    expect(event).toBeTruthy();
    expect(event!.processedAt).toBeTruthy();
    expect(event!.paymentId).toBe(payment.id);
  });

  it("reentrega DUPLICADA (mesmo event_id) → no-op idempotente (1 linha na fila, 1 transição)", async () => {
    const { orderId, payment } = await checkout();
    const payload = approvedPayload(payment, "dup-1");

    const first = await postWebhook("sandbox", payload);
    expect(first.statusCode).toBe(200);
    expect(first.json().processed).toBe(true);

    const second = await postWebhook("sandbox", payload);
    expect(second.statusCode).toBe(200);
    expect(second.json().duplicate).toBe(true);

    const events = await db.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.provider, "sandbox"));
    expect(events.length).toBe(1);
    expect(await countTransitions(orderId, "pagamento_aprovado")).toBe(1);
    expect(await paymentStatus(payment.id)).toBe("aprovado");
  });

  it("reentrega com o mesmo event_id e payload DIVERGENTE → aplica o payload PERSISTIDO (o conteúdo do id não muda)", async () => {
    const { orderId, payment } = await checkout();

    // 1ª entrega: evento de uma transação que ainda não existe localmente
    // (corrida checkout×webhook) → fica estacionado na fila.
    const first = await postWebhook("sandbox", {
      id: "dup-div",
      type: "payment.approved",
      data: { transactionId: "tx-ainda-inexistente" },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ processed: false, reason: "payment_not_found" });

    // 2ª entrega: MESMO event_id, conteúdo DIFERENTE (a transação real).
    const second = await postWebhook("sandbox", approvedPayload(payment, "dup-div"));
    expect(second.statusCode).toBe(200);
    expect(second.json().duplicate).toBe(true);
    expect(second.json().processed).toBe(false); // o payload PERSISTIDO segue sem pagamento local

    // O conteúdo divergente NÃO foi aplicado: o pagamento real não foi tocado.
    expect(await paymentStatus(payment.id)).toBe("pendente");
    expect(await orderStatus(orderId)).toBe("aguardando_pagamento");
    expect(await countTransitions(orderId, "pagamento_aprovado")).toBe(0);

    // A divergência fica registrada para investigação.
    const [event] = await db.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.eventId, "sandbox:dup-div"));
    const audits = await db
      .select()
      .from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.action, "payment.event_duplicate_divergent"), eq(schema.auditLogs.entityId, event!.id)));
    expect(audits.length).toBe(1);
  });

  it("duas entregas PARALELAS do mesmo evento → uma única linha, uma única transição", async () => {
    const { orderId, payment } = await checkout();
    const payload = approvedPayload(payment, "par-1");

    const [a, b] = await Promise.all([postWebhook("sandbox", payload), postWebhook("sandbox", payload)]);

    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    const events = await db.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.provider, "sandbox"));
    expect(events.length).toBe(1);
    expect(await countTransitions(orderId, "pagamento_aprovado")).toBe(1);
    expect(await paymentStatus(payment.id)).toBe("aprovado");
  });
});

// ---------------------------------------------------------------------------
// 2) Manutenção periódica: fila, backoff, dead-letter e recuperação
// ---------------------------------------------------------------------------

describe("payment_maintenance — fila de recuperação", () => {
  it("evento ESTACIONADO (pagamento ainda não existe) é aplicado quando o pagamento aparece", async () => {
    const { orderId, payment } = await checkout();

    // Simula o crash entre a cobrança no provedor e o INSERT local: o
    // pagamento some e volta com o MESMO identificador.
    await db.delete(schema.payments).where(eq(schema.payments.id, payment.id));

    const parked = await postWebhook("sandbox", approvedPayload(payment, "race-1"));
    expect(parked.statusCode).toBe(200);
    expect(parked.json()).toMatchObject({ processed: false, reason: "payment_not_found" });

    await db.insert(schema.payments).values({
      id: payment.id,
      orderId: payment.orderId,
      provider: payment.provider,
      method: payment.method,
      status: "pendente",
      amountCents: payment.amountCents,
      providerTransactionId: payment.providerTransactionId,
      createdAt: new Date(),
    });

    const summary = await recoverPendingEvents(db, { minBackoffMs: 0 });
    expect(summary.applied).toBe(1);

    expect(await orderStatus(orderId)).toBe("pagamento_aprovado");
    const [event] = await db.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.eventId, "sandbox:race-1"));
    expect(event!.processedAt).toBeTruthy();
    expect(event!.paymentId).toBe(payment.id);
  });

  it("BACKOFF: o evento só é retentado depois da janela (e o lease volta para a fila)", async () => {
    await db.insert(schema.paymentEvents).values({
      provider: "sandbox",
      eventId: "sandbox:backoff-1",
      type: "payment.approved",
      payload: { id: "backoff-1", type: "payment.approved", data: { transactionId: "tx-sem-pagamento" } },
      signatureValid: true,
      processedAt: null,
    });

    const first = await recoverPendingEvents(db, { minBackoffMs: 60_000, leaseMs: 30_000 });
    expect(first.parked).toBe(1);
    expect(first.skippedBackoff).toBe(0);

    const [afterFirst] = await db.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.eventId, "sandbox:backoff-1"));
    expect(afterFirst!.attempts).toBe(1);
    // Lease devolvido: o lease protege o PROCESSAMENTO concorrente, não a
    // repetição sequencial — o backoff é o gate entre as tentativas.
    expect(afterFirst!.leaseToken).toBeNull();
    expect(afterFirst!.leaseExpiresAt).toBeNull();

    const second = await recoverPendingEvents(db, { minBackoffMs: 60_000, leaseMs: 30_000 });
    expect(second.skippedBackoff).toBe(1);
    expect(second.parked).toBe(0);
    const [afterSecond] = await db.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.eventId, "sandbox:backoff-1"));
    expect(afterSecond!.attempts).toBe(1); // nenhuma tentativa nova

    // Janela vencida: a tentativa acontece de novo.
    await db
      .update(schema.paymentEvents)
      .set({ lastAttemptAt: new Date(Date.now() - 120_000) })
      .where(eq(schema.paymentEvents.eventId, "sandbox:backoff-1"));
    const third = await recoverPendingEvents(db, { minBackoffMs: 60_000, leaseMs: 30_000 });
    expect(third.parked).toBe(1);
    const [afterThird] = await db.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.eventId, "sandbox:backoff-1"));
    expect(afterThird!.attempts).toBe(2);
  });

  it("webhook chega com o LEASE da manutenção em posse de outro worker → aplicação ÚNICA (o dono do lease aborta)", async () => {
    const { orderId, payment } = await checkout();

    // Estado: a manutenção reivindicou o evento (lease ativo, token do worker-b).
    await db.insert(schema.paymentEvents).values({
      provider: "sandbox",
      eventId: "sandbox:lease-http-1",
      type: "payment.approved",
      payload: {
        id: "lease-http-1",
        type: "payment.approved",
        data: {
          transactionId: payment.providerTransactionId,
          amountCents: payment.amountCents,
          currency: "BRL",
        },
      },
      signatureValid: true,
      processedAt: null,
      leaseToken: "worker-b",
      leaseExpiresAt: new Date(Date.now() + 60_000),
    });

    // O webhook chega pelo caminho rápido: aplica o evento pendente.
    const res = await postWebhook("sandbox", approvedPayload(payment, "lease-http-1"));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, processed: true, duplicate: true });
    expect(await paymentStatus(payment.id)).toBe("aprovado");
    expect(await orderStatus(orderId)).toBe("pagamento_aprovado");
    expect(await countTransitions(orderId, "pagamento_aprovado")).toBe(1);

    // A manutenção posterior NÃO reaplica: o evento já saiu da fila.
    const summary = await recoverPendingEvents(db, { minBackoffMs: 0 });
    expect(summary.scanned).toBe(0);
    expect(summary.applied).toBe(0);
    expect(await countTransitions(orderId, "pagamento_aprovado")).toBe(1);
    expect(await paymentStatus(payment.id)).toBe("aprovado");
  });

  it("divergência de REFERÊNCIA EXTERNA é rejeitada e dead-letterada (não fica na fila para sempre)", async () => {
    const { orderId, payment } = await checkout();
    await db.insert(schema.paymentEvents).values({
      provider: "sandbox",
      eventId: "sandbox:ext-ref-1",
      type: "payment.approved",
      payload: {
        id: "ext-ref-1",
        type: "payment.approved",
        data: {
          transactionId: payment.providerTransactionId,
          amountCents: payment.amountCents,
          currency: "BRL",
          externalReference: "pedido-de-outro-cliente",
        },
      },
      signatureValid: true,
      processedAt: null,
    });

    const summary = await recoverPendingEvents(db, { minBackoffMs: 0, maxAttempts: 1 });
    expect(summary.rejected).toBe(1);
    expect(summary.deadLettered).toBe(1);

    const [event] = await db.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.eventId, "sandbox:ext-ref-1"));
    expect(event!.deadLetter).toBe(true);
    expect(event!.lastError).toContain("external_reference_mismatch");
    expect(await paymentStatus(payment.id)).toBe("pendente");
    expect(await orderStatus(orderId)).toBe("aguardando_pagamento");

    // A fila ficou limpa: o evento não é re processado para sempre.
    const second = await recoverPendingEvents(db, { minBackoffMs: 0, maxAttempts: 1 });
    expect(second.scanned).toBe(0);
  });

  it("CHARGEBACK pendente (crash antes de aplicar) é recuperado: disputa registrada, pagamento e pedido divergentes corrigidos", async () => {
    const { orderId, payment } = await checkout({ method: "cartao", cardToken: "ok" });
    expect(await orderStatus(orderId)).toBe("pagamento_aprovado");

    // Estado de crash: o evento de disputa está na fila, nada foi aplicado.
    await db.insert(schema.paymentEvents).values({
      provider: "sandbox",
      eventId: "sandbox:cb-1",
      type: "chargeback.received",
      payload: {
        id: "cb-1",
        type: "chargeback.received",
        data: {
          transactionId: payment.providerTransactionId,
          amountCents: payment.amountCents,
          disputeId: "disputa-1",
          reason: "não reconhecido",
        },
      },
      signatureValid: true,
      processedAt: null,
    });

    const summary = await recoverPendingEvents(db, { minBackoffMs: 0 });
    expect(summary.applied).toBe(1);

    const disputes = await db.select().from(schema.chargebacks).where(eq(schema.chargebacks.providerDisputeId, "disputa-1"));
    expect(disputes.length).toBe(1);
    expect(disputes[0]!.status).toBe("notificado");
    expect(disputes[0]!.amountCents).toBe(payment.amountCents);
    expect(disputes[0]!.orderId).toBe(orderId);

    expect(await paymentStatus(payment.id)).toBe("chargeback");
    expect(await orderStatus(orderId)).toBe("em_disputa");

    const [event] = await db.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.eventId, "sandbox:cb-1"));
    expect(event!.processedAt).toBeTruthy();

    // A fila NÃO repete a disputa (o evento saiu da fila).
    const second = await recoverPendingEvents(db, { minBackoffMs: 0 });
    expect(second.scanned).toBe(0);
    const allDisputes = await db.select().from(schema.chargebacks);
    expect(allDisputes.length).toBe(1);
  });

  it("gateway CONFIGURADO sem adapter (credencial ausente) NÃO descarta o evento — fica estacionado e só sai por idade", async () => {
    await db.insert(schema.gatewayConfigs).values({
      id: crypto.randomUUID(),
      provider: "gateway-sem-credencial",
      enabled: true,
      isDefault: false,
      methods: ["pix"],
      pixDiscountPercent: 0,
    });
    await db.insert(schema.paymentEvents).values({
      provider: "gateway-sem-credencial",
      eventId: "gsc:1",
      type: "payment.approved",
      payload: { id: "1", type: "payment.approved", data: { transactionId: "tx-1" } },
      signatureValid: true,
      processedAt: null,
    });

    const summary = await recoverPendingEvents(db, { minBackoffMs: 0, maxAgeDays: 30 });
    expect(summary.parked).toBe(1);
    expect(summary.deadLettered).toBe(0);
    const [row] = await db.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.eventId, "gsc:1"));
    expect(row!.deadLetter).toBe(false);
    expect(row!.processedAt).toBeNull();

    // Idade vencida: aí sim sai da fila, com o motivo PRECISO.
    await db
      .update(schema.paymentEvents)
      .set({ createdAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000) })
      .where(eq(schema.paymentEvents.eventId, "gsc:1"));
    const aged = await recoverPendingEvents(db, { minBackoffMs: 0, maxAgeDays: 30 });
    expect(aged.deadLettered).toBe(1);
    const [rowAfter] = await db.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.eventId, "gsc:1"));
    expect(rowAfter!.lastError).toContain("gateway_not_configured");
  });

  it("status DEFINITIVO do gateway CONTRADIZ o evento → rejeitado (o estado local não diverge do provedor)", async () => {
    // FAKE local (sem rede): o provedor afirma RECUSADO para uma transação
    // cujo evento diz "aprovado" (e o evento não traz valor → a validação
    // consulta o gateway).
    const provider = "fake-contraditorio";
    registerAdapter(new FakeGatewayAdapter(provider, { status: "recusado", amountCents: 10000 }));
    const { orderId, payment } = await createPendingOrderWithPayment({
      provider,
      providerTransactionId: "tx-fake-1",
      amountCents: 10000,
    });
    await db.insert(schema.paymentEvents).values({
      provider,
      eventId: "fake:contra-1",
      type: "payment.approved",
      payload: { id: "contra-1", type: "payment.approved", data: { transactionId: "tx-fake-1" } },
      signatureValid: true,
      processedAt: null,
    });

    const summary = await recoverPendingEvents(db, { minBackoffMs: 0, maxAttempts: 1 });
    expect(summary.rejected).toBe(1);
    expect(summary.deadLettered).toBe(1);

    const [event] = await db.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.eventId, "fake:contra-1"));
    expect(event!.lastError).toContain("gateway_status_mismatch");
    expect(await paymentStatus(payment.id)).toBe("pendente");
    expect(await orderStatus(orderId)).toBe("aguardando_pagamento");
  });
});

// ---------------------------------------------------------------------------
// 3) Rejeição indevida de evento válido (vinculação da conta)
// ---------------------------------------------------------------------------

describe("vínculo da conta do estabelecimento — o evento válido não pode ser bloqueado", () => {
  it("gateway com accountId cujo provedor NÃO ecoa a conta → aprovação com advertência auditada", async () => {
    // FAKE local (sem rede): o provedor NÃO ecoa `accountId` no webhook.
    const provider = "fake-sem-conta";
    registerAdapter(new FakeGatewayAdapter(provider, { status: "aprovado", amountCents: 10000 }));
    await db.insert(schema.gatewayConfigs).values({
      id: crypto.randomUUID(),
      provider,
      enabled: true,
      isDefault: false,
      methods: ["pix"],
      pixDiscountPercent: 0,
      credentialsEncrypted: encryptSecret(JSON.stringify({ accountId: "loja-oficial-1" })),
    });
    const { orderId, payment } = await createPendingOrderWithPayment({
      provider,
      providerTransactionId: "tx-sem-conta-1",
      amountCents: 10000,
    });

    const res = await postWebhook(provider, {
      id: "sem-conta-1",
      type: "payment.approved",
      data: { transactionId: "tx-sem-conta-1", amountCents: 10000, currency: "BRL" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().processed).toBe(true);
    expect(await paymentStatus(payment.id)).toBe("aprovado");
    expect(await orderStatus(orderId)).toBe("pagamento_aprovado");

    const audits = await db
      .select()
      .from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.action, "payment.account_binding_unverifiable"), eq(schema.auditLogs.entityId, payment.id)));
    expect(audits.length).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 4) Reparo de estado parcial (pagamento e pedido divergentes)
// ---------------------------------------------------------------------------

describe("reparo de divergência entre pagamento e pedido", () => {
  it("pagamento aprovado com pedido ainda aguardando → a manutenção alinha o pedido (uma vez só)", async () => {
    const { orderId, payment } = await checkout();
    await db.update(schema.payments).set({ status: "aprovado", capturedAt: new Date() }).where(eq(schema.payments.id, payment.id));

    const first = await repairPartialApplications(db);
    expect(first.repaired).toBe(1);
    expect(await orderStatus(orderId)).toBe("pagamento_aprovado");

    const second = await repairPartialApplications(db);
    expect(second.repaired).toBe(0);
    expect(await countTransitions(orderId, "pagamento_aprovado")).toBe(1);
  });
});
