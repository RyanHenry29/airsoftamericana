// language: TS, file: apps/api/src/services/customer-notifications.test.ts, target: vitest
// Fase 6 (auditoria): alertas ao cliente por mudança de estado (e-mail via outbox).
import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import { buildCustomerAlert, notifyCustomerOrderStatus, CUSTOMER_ALERT_STATUSES } from "./customer-notifications.js";
import { config } from "../config.js";

let db: any;

const TAG = `custnotif${Date.now()}`;

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

describe("buildCustomerAlert — mapeamento status → aviso", () => {
  it("pagamento_aprovado gera alerta de pagamento aprovado", () => {
    const alert = buildCustomerAlert({
      order: { id: "00000000-0000-0000-0000-000000000001", number: "AA-2026-0001", customerId: "00000000-0000-0000-0000-000000000002", status: "pagamento_aprovado", totalCents: 19900 },
      toStatus: "pagamento_aprovado",
    });
    expect(alert).not.toBeNull();
    expect(alert!.kind).toBe("order.pagamento_aprovado");
    expect(alert!.title).toBe("Pagamento aprovado");
    expect(alert!.body).toContain("AA-2026-0001");
  });

  it("enviado com transportadora/código gera alerta com rastreio", () => {
    const alert = buildCustomerAlert({
      order: { id: "00000000-0000-0000-0000-000000000001", number: "AA-2026-0001", customerId: "00000000-0000-0000-0000-000000000002", status: "enviado", totalCents: 19900 },
      toStatus: "enviado",
      shipment: { carrier: "Correios", trackingCode: "ABC123XYZ" },
    });
    expect(alert).not.toBeNull();
    expect(alert!.kind).toBe("order.enviado");
    expect(alert!.body).toContain("ABC123XYZ");
  });

  it("entregue gera alerta de entrega", () => {
    const alert = buildCustomerAlert({
      order: { id: "00000000-0000-0000-0000-000000000001", number: "AA-2026-0001", customerId: "00000000-0000-0000-0000-000000000002", status: "entregue", totalCents: 19900 },
      toStatus: "entregue",
    });
    expect(alert!.kind).toBe("order.entregue");
  });

  it("cancelado gera alerta de severidade warning", () => {
    const alert = buildCustomerAlert({
      order: { id: "00000000-0000-0000-0000-000000000001", number: "AA-2026-0001", customerId: "00000000-0000-0000-0000-000000000002", status: "cancelado", totalCents: 19900 },
      toStatus: "cancelado",
      reason: "Pagamento recusado",
    });
    expect(alert!.kind).toBe("order.cancelado");
    expect(alert!.severity).toBe("warning");
  });

  it("chargeback_recebido usa o rótulo do próprio status no título (assunto do e-mail)", () => {
    const alert = buildCustomerAlert({
      order: { id: "00000000-0000-0000-0000-000000000001", number: "AA-2026-0001", customerId: "00000000-0000-0000-0000-000000000002", status: "chargeback_recebido", totalCents: 19900 },
      toStatus: "chargeback_recebido",
    });
    expect(alert!.kind).toBe("order.disputa");
    expect(alert!.title).toBe("Chargeback recebido");
  });

  it("status fora do mapeamento não gera alerta", () => {
    expect(CUSTOMER_ALERT_STATUSES).toContain("pagamento_aprovado");
    expect(CUSTOMER_ALERT_STATUSES).not.toContain("em_analise_antifraude");
    const alert = buildCustomerAlert({
      order: { id: "00000000-0000-0000-0000-000000000001", number: "AA-2026-0001", customerId: "00000000-0000-0000-0000-000000000002", status: "em_analise_antifraude", totalCents: 19900 },
      toStatus: "em_analise_antifraude",
    });
    expect(alert).toBeNull();
  });
});

describe("notifyCustomerOrderStatus — outbox e e-mail", () => {
  it("grava alerta no outbox para pagamento_aprovado (e-mail pulado sem chave)", async () => {
    const email = `alert-${TAG}@t.local`;
    const [customer] = await db.insert(schema.customers).values({ name: "Cliente Alerta", email, passwordHash: "hash" } as any).returning();
    const [order] = await db
      .insert(schema.orders)
      .values({
        number: `ALR${Date.now().toString(36).slice(-6)}${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        customerId: customer!.id,
        status: "pagamento_aprovado",
        subtotalCents: 19900,
        totalCents: 19900,
        addressJson: { recipient: "Cli", zip: "13000000" },
      } as any)
      .returning();

    // O outbox é global: outros testes já gravaram alertas desse tipo. A
    // asserção precisa ser sobre a LINHA NOVA, não sobre o total da tabela —
    // e a limpeza não pode apagar o alerta de outro teste.
    const kindWhere = eq(schema.notifications.kind, "order.pagamento_aprovado");
    const before = await db.select({ id: schema.notifications.id }).from(schema.notifications).where(kindWhere);
    const beforeIds = new Set(before.map((r: any) => r.id));

    await notifyCustomerOrderStatus(db, config, {
      order: { id: order!.id, number: order!.number, customerId: order!.customerId, status: "pagamento_aprovado", totalCents: order!.totalCents },
      toStatus: "pagamento_aprovado",
    });

    const rows = await db.select().from(schema.notifications).where(kindWhere);
    const created = rows.filter((r: any) => !beforeIds.has(r.id));
    expect(created).toHaveLength(1);
    expect(created[0]!.title).toBe("Pagamento aprovado");
    expect(created[0]!.body).toContain(order!.number);

    await db.delete(schema.notifications).where(eq(schema.notifications.id, created[0]!.id));
  });
});
