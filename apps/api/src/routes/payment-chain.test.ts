// language: TS, file: apps/api/src/routes/payment-chain.test.ts, target: vitest + PGlite
/**
 * Cadeia de integridade do pedido — o que o painel pode (e não pode) fazer.
 *
 * Defeitos cobertos:
 *   B-05: revisão antifraude movia o pedido para `pagamento_aprovado` sem
 *          pagamento aprovado — liberar envio sem dinheiro.
 *   B-06: transição administrativa gravava `orders.status` direto (sem
 *          `order_status_history`, sem estoque, sem auditoria).
 *   B-03: regressão `estornado → aprovado` (aprovação antiga reabre pagamento
 *          devolvido).
 *   B-02: evento `payment.pending` (provedor avisa que o status mudou, sem
 *          dizer qual) só vira aprovação depois de consultar o gateway.
 *
 * Fakes locais, sem rede e sem gateway real.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { createServer } from "../../index.js";
import { getDb, schema } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { hashPassword } from "../lib/crypto.js";
import { csrfTokenFor } from "../lib/csrf.js";
import { createSession, ADMIN_SESSION_COOKIE } from "../services/sessions.js";
import { applyPaymentEvent } from "../services/payments/webhook-events.js";
import { registerAdapter } from "../services/payments/types.js";
import type { NormalizedWebhookEvent, PaymentAdapter } from "../services/payments/types.js";

let db: any;
let app: Awaited<ReturnType<typeof createServer>>;
let sessionToken = "";

const CUSTOMER_EMAIL = "cadeia@test.local";

beforeAll(async () => {
  db = await getDb();
  await migrate(db);

  const [user] = await db
    .insert(schema.users)
    .values({
      email: `cadeia-admin-${Date.now()}@test.local`,
      passwordHash: await hashPassword("Senha123!"),
      name: "Cadeia",
      role: "superadmin",
      active: true,
      mfaEnabled: true,
    })
    .returning();
  const session = await createSession(db, { userId: user!.id, mfaVerified: true });
  sessionToken = session.token;

  app = await createServer();
  await app.ready();
});

beforeEach(async () => {
  await db.execute(`DELETE FROM "payment_events"`).catch(() => {});
  await db.execute(`DELETE FROM "payments"`).catch(() => {});
  await db.execute(`DELETE FROM "fraud_review_events"`).catch(() => {});
  await db.execute(`DELETE FROM "fraud_assessments"`).catch(() => {});
  await db.execute(`DELETE FROM "order_status_history"`).catch(() => {});
  await db.execute(`DELETE FROM "order_items"`).catch(() => {});
  await db.execute(`DELETE FROM "orders"`).catch(() => {});
  await db.execute(`DELETE FROM "audit_logs"`).catch(() => {});
});

async function seedCustomer() {
  const rows = await db
    .select()
    .from(schema.customers)
    .where(eq(schema.customers.email, CUSTOMER_EMAIL));
  if (rows[0]) return rows[0].id as string;
  const [customer] = await db
    .insert(schema.customers)
    .values({
      name: "Cliente Cadeia",
      email: CUSTOMER_EMAIL,
      passwordHash: "hash",
      cpf: "12345678901",
      phone: "19999999999",
      ageVerifiedAt: new Date(),
      bornAt: new Date("1990-01-01T00:00:00.000Z"),
    })
    .returning();
  return customer!.id as string;
}

async function seedOrder(status = "aguardando_pagamento") {
  const customerId = await seedCustomer();
  const [order] = await db
    .insert(schema.orders)
    .values({
      number: `PED-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      customerId,
      status,
      subtotalCents: 10000,
      totalCents: 10000,
      paymentMethod: "pix",
      addressJson: { recipient: "Cliente", zip: "13000000" },
    })
    .returning();
  return order!;
}

async function seedPayment(orderId: string, status: string, amountCents = 10000) {
  const [payment] = await db
    .insert(schema.payments)
    .values({
      id: crypto.randomUUID(),
      orderId,
      provider: "sandbox",
      method: "pix",
      status,
      amountCents,
      providerTransactionId: `sbx_${crypto.randomUUID()}`,
      createdAt: new Date(),
    })
    .returning();
  return payment!;
}

async function seedAssessment(orderId: string) {
  const [assessment] = await db
    .insert(schema.fraudAssessments)
    .values({
      id: crypto.randomUUID(),
      orderId,
      level: "medio",
      score: 50,
      // `action` é NOT NULL no banco (o default do Drizzle não existe no
      // banco) — mesma semântica do motor de risco: bloquear/revisar/liberar.
      action: "revisar",
      reasons: [],
      createdAt: new Date(),
    })
    .returning();
  return assessment!;
}

function adminHeaders() {
  return {
    cookie: `${ADMIN_SESSION_COOKIE}=${sessionToken}`,
    "x-csrf-token": csrfTokenFor(sessionToken),
  };
}

describe("B-05 — revisão antifraude exige pagamento aprovado", () => {
  it("aprovar sem pagamento aprovado NÃO move o pedido para 'pago'", async () => {
    const order = await seedOrder("em_analise_antifraude");
    await seedPayment(order.id, "pendente");
    const assessment = await seedAssessment(order.id);

    const res = await app.inject({
      method: "POST",
      url: `/api/admin/fraud/assessments/${assessment.id}/review`,
      headers: adminHeaders(),
      payload: { action: "approve", note: "analisado" },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { orderTransition: { attempted: boolean; ok: boolean; reason?: string } };
    expect(body.orderTransition.attempted).toBe(true);
    expect(body.orderTransition.ok).toBe(false);
    expect(body.orderTransition.reason).toMatch(/pendente/i);

    const [reloaded] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(reloaded!.status).toBe("em_analise_antifraude");
  });

  it("aprovar SEM pagamento registrado NÃO move o pedido para 'pago'", async () => {
    const order = await seedOrder("em_analise_antifraude");
    const assessment = await seedAssessment(order.id);

    const res = await app.inject({
      method: "POST",
      url: `/api/admin/fraud/assessments/${assessment.id}/review`,
      headers: adminHeaders(),
      payload: { action: "approve" },
    });

    const body = res.json() as { orderTransition: { ok: boolean; reason?: string } };
    expect(body.orderTransition.ok).toBe(false);
    expect(body.orderTransition.reason).toMatch(/sem pagamento/i);
    const [reloaded] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(reloaded!.status).toBe("em_analise_antifraude");
  });

  it("aprovar COM pagamento aprovado move o pedido para 'pago' e registra o histórico", async () => {
    const order = await seedOrder("em_analise_antifraude");
    await seedPayment(order.id, "aprovado");
    const assessment = await seedAssessment(order.id);

    const res = await app.inject({
      method: "POST",
      url: `/api/admin/fraud/assessments/${assessment.id}/review`,
      headers: adminHeaders(),
      payload: { action: "approve", note: "cliente conhecido" },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { orderTransition: { attempted: boolean; ok: boolean; to?: string } };
    expect(body.orderTransition.ok).toBe(true);
    expect(body.orderTransition.to).toBe("pagamento_aprovado");

    const [reloaded] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(reloaded!.status).toBe("pagamento_aprovado");

    const history = await db
      .select()
      .from(schema.orderStatusHistory)
      .where(eq(schema.orderStatusHistory.orderId, order.id));
    expect(history.some((h: any) => h.toStatus === "pagamento_aprovado")).toBe(true);
  });
});

describe("B-06 — transição administrative pelo serviço central", () => {
  it("grava order_status_history e audit_logs (o caminho antigo perdia os dois)", async () => {
    const order = await seedOrder("aguardando_pagamento");

    const res = await app.inject({
      method: "POST",
      url: `/api/admin/orders/${order.id}/transition`,
      headers: adminHeaders(),
      payload: { status: "em_analise_antifraude" },
    });

    expect(res.statusCode).toBe(200);
    const [reloaded] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(reloaded!.status).toBe("em_analise_antifraude");

    const history = await db
      .select()
      .from(schema.orderStatusHistory)
      .where(eq(schema.orderStatusHistory.orderId, order.id));
    expect(history.length).toBe(1);
    expect(history[0]!.fromStatus).toBe("aguardando_pagamento");
    expect(history[0]!.toStatus).toBe("em_analise_antifraude");

    const audits = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, order.id));
    expect(audits.some((a: any) => a.action === "order.transition")).toBe(true);
  });

  it("transição para 'pago' sem pagamento aprovado é recusada (409)", async () => {
    const order = await seedOrder("aguardando_pagamento");
    await seedPayment(order.id, "pendente");

    const res = await app.inject({
      method: "POST",
      url: `/api/admin/orders/${order.id}/transition`,
      headers: adminHeaders(),
      payload: { status: "pagamento_aprovado" },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("payment_not_approved");
    const [reloaded] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(reloaded!.status).toBe("aguardando_pagamento");
  });

  it("transição para 'pago' COM pagamento aprovado é aceita", async () => {
    const order = await seedOrder("aguardando_pagamento");
    await seedPayment(order.id, "aprovado");

    const res = await app.inject({
      method: "POST",
      url: `/api/admin/orders/${order.id}/transition`,
      headers: adminHeaders(),
      payload: { status: "pagamento_aprovado" },
    });

    expect(res.statusCode).toBe(200);
    const [reloaded] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(reloaded!.status).toBe("pagamento_aprovado");
  });

  it("transição inválida continua 409", async () => {
    const order = await seedOrder("cancelado");
    const res = await app.inject({
      method: "POST",
      url: `/api/admin/orders/${order.id}/transition`,
      headers: adminHeaders(),
      payload: { status: "pagamento_aprovado" },
    });
    expect(res.statusCode).toBe(409);
  });
});

describe("B-03 — estados financeiros terminais não regridem", () => {
  it("estornado → aprovado é ignorado e auditado", async () => {
    const order = await seedOrder("aguardando_pagamento");
    const payment = await seedPayment(order.id, "estornado");

    const outcome = await applyPaymentEvent(db, {
      provider: "sandbox",
      event: {
        eventId: `cadeia:estorno:${payment.id}`,
        type: "payment.approved",
        providerTransactionId: payment.providerTransactionId as string,
        amountCents: 10000,
        raw: {},
      },
      payment,
    });

    expect(outcome.applied).toBe(false);
    expect(outcome.reason).toBe("payment_regression_ignored");
    const [reloaded] = await db.select().from(schema.payments).where(eq(schema.payments.id, payment.id));
    expect(reloaded!.status).toBe("estornado");
    const audits = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, payment.id));
    expect(audits.some((a: any) => a.action === "payment.regression_ignored")).toBe(true);
  });
});

describe("B-02 — evento pendente só vira aprovação depois de consultar o gateway", () => {
  /** Adapter fake local: consulta devolve o status que o "provedor" informa. */
  function fakeAdapter(status: "aprovado" | "pendente" | "autorizado"): PaymentAdapter {
    const adapter: PaymentAdapter = {
      provider: "fakechain",
      signatureHeader: "x-signature",
      isConfigured: () => true,
      supportsMethod: () => true,
      async createPayment() {
        throw new Error("não usado");
      },
      async capture() {
        return { status: "aprovado", amountCents: 0 };
      },
      async refund() {
        return { providerRefundId: "x", status: "estornado" };
      },
      verifyWebhookSignature: () => true,
      parseWebhook: () => {
        throw new Error("não usado");
      },
      async queryPayment() {
        return { status, amountCents: 10000, currency: "BRL" };
      },
    };
    registerAdapter(adapter);
    return adapter;
  }

  it("pendente + gateway 'aprovado' → pagamento aprovado e pedido pago", async () => {
    fakeAdapter("aprovado");
    const order = await seedOrder("aguardando_pagamento");
    const payment = await seedPayment(order.id, "pendente");

    const event: NormalizedWebhookEvent = {
      eventId: `cadeia:pendente:${payment.id}`,
      type: "payment.pending",
      providerTransactionId: payment.providerTransactionId as string,
      raw: {},
    };

    const outcome = await applyPaymentEvent(db, { provider: "fakechain", event, payment });

    expect(outcome.applied).toBe(true);
    expect(outcome.paymentStatus).toBe("aprovado");
    const [reloaded] = await db.select().from(schema.payments).where(eq(schema.payments.id, payment.id));
    expect(reloaded!.status).toBe("aprovado");
    const [orderRow] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(orderRow!.status).toBe("pagamento_aprovado");
  });

  it("pendente + gateway ainda 'pendente' → NADA muda no pagamento nem no pedido", async () => {
    fakeAdapter("pendente");
    const order = await seedOrder("aguardando_pagamento");
    const payment = await seedPayment(order.id, "pendente");

    const outcome = await applyPaymentEvent(db, {
      provider: "fakechain",
      event: {
        eventId: `cadeia:pendente2:${payment.id}`,
        type: "payment.pending",
        providerTransactionId: payment.providerTransactionId as string,
        raw: {},
      },
      payment,
    });

    expect(outcome.applied).toBe(false);
    expect(outcome.reason).toBe("payment_pending");
    const [reloaded] = await db.select().from(schema.payments).where(eq(schema.payments.id, payment.id));
    expect(reloaded!.status).toBe("pendente");
    const [orderRow] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(orderRow!.status).toBe("aguardando_pagamento");
  });
});
