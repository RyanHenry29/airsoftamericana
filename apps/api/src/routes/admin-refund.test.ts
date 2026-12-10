// language: TS, file: apps/api/src/routes/admin-refund.test.ts, target: vitest + PGlite
/**
 * PAG-04 — estorno pelo painel: POST /api/admin/payments/:id/refund.
 *
 * O estorno sai pelo adapter do provedor do pagamento (sandbox aqui), grava
 * linha em `refunds` com motivo e autor, e só mexe no pedido quando o
 * estorno é total (pedido → reembolsado pela transição central).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { createServer } from "../../index.js";
import { getDb, schema, type Db } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { hashPassword } from "../lib/crypto.js";
import { csrfTokenFor } from "../lib/csrf.js";
import { createSession, ADMIN_SESSION_COOKIE } from "../services/sessions.js";

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

let db: Db;
let app: Awaited<ReturnType<typeof createServer>>;
let admin: { token: string; csrf: string; userId: string };
let attendant: { token: string; csrf: string };

function headers(who: { token: string; csrf: string } = admin) {
  return {
    cookie: `${ADMIN_SESSION_COOKIE}=${who.token}`,
    "x-csrf-token": who.csrf,
    "content-type": "application/json",
  };
}

async function seedPaidPayment(status = "aprovado", amountCents = 10000) {
  const suffix = Math.random().toString(36).slice(2, 8);
  const [cust] = await db
    .insert(schema.customers)
    .values({ name: "Refund Tester", email: `refund-${RUN}-${suffix}@t.local`, passwordHash: await hashPassword("Senha123!") } as any)
    .returning();
  const [order] = await db
    .insert(schema.orders)
    .values({
      number: `RF${suffix}`.toUpperCase(),
      customerId: cust!.id,
      status: "pagamento_aprovado",
      subtotalCents: amountCents,
      totalCents: amountCents,
      addressJson: { recipient: "Tester" },
      termsVersion: "1.0",
    } as any)
    .returning();
  const [pay] = await db
    .insert(schema.payments)
    .values({
      orderId: order!.id,
      provider: "sandbox",
      method: "pix",
      status,
      amountCents,
      providerTransactionId: `sbx_tx_${RUN}_${suffix}`,
    } as any)
    .returning();
  return { order: order!, payment: pay! };
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
  await db
    .insert(schema.gatewayConfigs)
    .values({
      id: crypto.randomUUID(),
      provider: "sandbox",
      enabled: true,
      isDefault: true,
      methods: ["pix", "cartao", "boleto"],
      pixDiscountPercent: 0,
    } as any)
    .onConflictDoNothing();
  const mkUser = async (role: string, tag: string) => {
    const [u] = await db
      .insert(schema.users)
      .values({ email: `${tag}-${RUN}@t.local`, passwordHash: await hashPassword("Senha123!"), name: tag, role, active: true, mfaEnabled: true })
      .returning();
    const s = await createSession(db, { userId: u!.id, mfaVerified: true });
    return { token: s.token, csrf: csrfTokenFor(s.token), userId: u!.id };
  };
  admin = await mkUser("superadmin", "refund-admin");
  attendant = await mkUser("atendimento", "refund-att");
  app = await createServer();
  await app.ready();
});

afterAll(async () => {
  await app?.close();
});

describe("estorno pelo painel (PAG-04)", () => {
  it("parcial: estorna valor com motivo, grava refunds com autor e mantém o pagamento aprovado", async () => {
    const { payment } = await seedPaidPayment("aprovado", 10000);
    const res = await app.inject({
      method: "POST",
      url: `/api/admin/payments/${payment.id}/refund`,
      headers: headers(),
      payload: { amountCents: 4000, reason: "Cliente desistiu da compra" },
    });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.refund.amountCents).toBe(4000);
    expect(body.refund.reason).toBe("Cliente desistiu da compra");
    expect(body.paymentStatus).toBe("aprovado");
    expect(body.refundedCents).toBe(4000);

    const rows = await db.select().from(schema.refunds).where(eq(schema.refunds.paymentId, payment.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.requestedByUserId).toBe(admin.userId);
    expect(rows[0]!.providerRefundId).toBeTruthy();
  });

  it("total (sem valor = restante): pagamento estornado e pedido reembolsado", async () => {
    const { order, payment } = await seedPaidPayment("aprovado", 10000);
    const first = await app.inject({
      method: "POST",
      url: `/api/admin/payments/${payment.id}/refund`,
      headers: headers(),
      payload: { amountCents: 4000, reason: "Parcial de conferência" },
    });
    expect(first.statusCode, first.body).toBe(200);

    const res = await app.inject({
      method: "POST",
      url: `/api/admin/payments/${payment.id}/refund`,
      headers: headers(),
      payload: { reason: "Restante do estorno" },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().refund.amountCents).toBe(6000);
    expect(res.json().paymentStatus).toBe("estornado");
    expect(res.json().refundedCents).toBe(10000);
    expect(res.json().orderStatus).toBe("reembolsado");

    const [payRow] = await db.select().from(schema.payments).where(eq(schema.payments.id, payment.id));
    expect(payRow!.status).toBe("estornado");
    const [ordRow] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect(ordRow!.status).toBe("reembolsado");
  });

  it("sem motivo é recusado (400) e nada é estornado", async () => {
    const { payment } = await seedPaidPayment("aprovado", 5000);
    const res = await app.inject({
      method: "POST",
      url: `/api/admin/payments/${payment.id}/refund`,
      headers: headers(),
      payload: { amountCents: 1000, reason: "  " },
    });
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json().error.code).toBe("invalid_input");
    const rows = await db.select().from(schema.refunds).where(eq(schema.refunds.paymentId, payment.id));
    expect(rows).toHaveLength(0);
  });

  it("valor acima do restante é recusado (400 invalid_amount)", async () => {
    const { payment } = await seedPaidPayment("aprovado", 5000);
    const res = await app.inject({
      method: "POST",
      url: `/api/admin/payments/${payment.id}/refund`,
      headers: headers(),
      payload: { amountCents: 5001, reason: "Tanto" },
    });
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json().error.code).toBe("invalid_amount");
  });

  it("pagamento não aprovado não estorna (409 invalid_state)", async () => {
    const { payment } = await seedPaidPayment("pendente", 5000);
    const res = await app.inject({
      method: "POST",
      url: `/api/admin/payments/${payment.id}/refund`,
      headers: headers(),
      payload: { reason: "Não pago" },
    });
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json().error.code).toBe("invalid_state");
  });

  it("perfil sem permissão de pagamento não estorna (403)", async () => {
    const { payment } = await seedPaidPayment("aprovado", 5000);
    const res = await app.inject({
      method: "POST",
      url: `/api/admin/payments/${payment.id}/refund`,
      headers: headers(attendant),
      payload: { reason: "Teste RBAC" },
    });
    expect(res.statusCode, res.body).toBe(403);
  });
});
