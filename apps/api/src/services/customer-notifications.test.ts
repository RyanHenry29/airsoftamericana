// language: TS, file: apps/api/src/services/customer-notifications.test.ts, target: vitest
// Fase 6 (auditoria): alertas ao cliente por mudança de estado (e-mail via outbox).
import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import {
  buildCustomerAlert,
  buildCustomerDeliveryDelayedAlert,
  buildCustomerDeliveryProblemAlert,
  isCustomerDeliveryOverdue,
  isCustomerDeliveryProblemStatus,
  notifyCustomerDeliveryDelayed,
  notifyCustomerDeliveryProblem,
  notifyCustomerOrderStatus,
  CUSTOMER_ALERT_STATUSES,
} from "./customer-notifications.js";
import { applyTrackingUpdate } from "./shipping/melhor-envio-webhook.js";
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

// RAS-03/W5: eventos de transporte (problema/atraso) também alertam o cliente.
// Verde = builder/predicado puro + notify idempotente + gancho no núcleo
// compartilhado webhook/sync (applyTrackingUpdate), mesma transação.
describe("cliente: problema e atraso na entrega (RAS-03)", () => {
  const baseOrder = {
    id: "00000000-0000-0000-0000-000000000001",
    number: "AA-2026-0001",
    customerId: "00000000-0000-0000-0000-000000000002",
    status: "enviado",
    totalCents: 19900,
  };

  it("status de exceção do provedor é classificado como problema; entregue/postada não", () => {
    for (const s of ["nao_entregue", "pausada", "suspensa", "exception", "problema", "failed", "delivery_exception"]) {
      expect(isCustomerDeliveryProblemStatus(s), s).toBe(true);
    }
    for (const s of ["entregue", "postada", "recebida_no_ponto", null, undefined]) {
      expect(isCustomerDeliveryProblemStatus(s), String(s)).toBe(false);
    }
  });

  it("buildCustomerDeliveryProblemAlert monta aviso PT-BR com pedido, descrição e rastreio", () => {
    const alert = buildCustomerDeliveryProblemAlert({
      order: baseOrder,
      toStatus: "enviado",
      shipment: { carrier: "Correios", trackingCode: "ABC123XYZ" },
      shipmentEvent: { status: "nao_entregue", description: "Não entregue" },
    });
    expect(alert!.kind).toBe("order.entrega_problema");
    expect(alert!.title).toBe("Problema na entrega");
    expect(alert!.severity).toBe("warning");
    expect(alert!.body).toContain("AA-2026-0001");
    expect(alert!.body).toContain("Não entregue");
    expect(alert!.body).toContain("ABC123XYZ");
  });

  it("buildCustomerDeliveryDelayedAlert monta aviso de atraso com o pedido", () => {
    const alert = buildCustomerDeliveryDelayedAlert({
      order: baseOrder,
      toStatus: "enviado",
      shipment: { carrier: "Correios", trackingCode: "ABC123XYZ" },
    });
    expect(alert!.kind).toBe("order.entrega_atrasada");
    expect(alert!.title).toBe("Entrega atrasada");
    expect(alert!.severity).toBe("warning");
    expect(alert!.body).toContain("AA-2026-0001");
    expect(alert!.body).toContain("ABC123XYZ");
  });

  it("isCustomerDeliveryOverdue espelha o painel: enviado + prazo estourado + não entregue", () => {
    const now = new Date("2026-12-12T12:00:00Z");
    const shipped = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000);
    expect(isCustomerDeliveryOverdue({ shippedAt: shipped(10), estimatedDays: 3, deliveredAt: null }, now)).toBe(true);
    expect(isCustomerDeliveryOverdue({ shippedAt: shipped(1), estimatedDays: 5, deliveredAt: null }, now)).toBe(false);
    expect(isCustomerDeliveryOverdue({ shippedAt: shipped(10), estimatedDays: 3, deliveredAt: shipped(9) }, now)).toBe(false);
    expect(isCustomerDeliveryOverdue({ shippedAt: null, estimatedDays: 3, deliveredAt: null }, now)).toBe(false);
    expect(isCustomerDeliveryOverdue({ shippedAt: shipped(10), estimatedDays: null, deliveredAt: null }, now)).toBe(false);
  });

  async function seedClientePedido(prefix: string) {
    const email = `${prefix}-${TAG}@t.local`;
    const [customer] = await db.insert(schema.customers).values({ name: "Cliente Transporte", email, passwordHash: "hash" } as any).returning();
    const [order] = await db
      .insert(schema.orders)
      .values({
        number: `${prefix}${Date.now().toString(36).slice(-6)}${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        customerId: customer!.id,
        status: "enviado",
        subtotalCents: 19900,
        totalCents: 19900,
        addressJson: { recipient: "Cli", zip: "13000000" },
      } as any)
      .returning();
    return { customer: customer!, order: order! };
  }

  async function novasNotificacoes(kind: string, beforeIds: Set<string>) {
    const rows = await db.select().from(schema.notifications).where(eq(schema.notifications.kind, kind));
    return rows.filter((r: any) => !beforeIds.has(r.id));
  }

  async function idsDe(kind: string): Promise<Set<string>> {
    const rows = await db.select({ id: schema.notifications.id }).from(schema.notifications).where(eq(schema.notifications.kind, kind));
    return new Set<string>(rows.map((r: any) => r.id));
  }

  it("notifyCustomerDeliveryProblem grava no outbox uma vez (2ª chamada é idempotente)", async () => {
    const { order } = await seedClientePedido("PRB");
    const before = await idsDe("order.entrega_problema");
    const input = {
      order: { id: order!.id, number: order!.number, customerId: order!.customerId, status: "enviado", totalCents: order!.totalCents },
      toStatus: "enviado",
      shipment: { carrier: "Correios", trackingCode: "PRB123BR" },
      shipmentEvent: { status: "nao_entregue", description: "Não entregue" },
    };
    expect(await notifyCustomerDeliveryProblem(db, config, input)).toBe(true);
    expect(await notifyCustomerDeliveryProblem(db, config, input)).toBe(false);
    const created = await novasNotificacoes("order.entrega_problema", before);
    expect(created).toHaveLength(1);
    expect(created[0]!.body).toContain(order!.number);
    await db.delete(schema.notifications).where(eq(schema.notifications.id, created[0]!.id));
  });

  it("notifyCustomerDeliveryDelayed grava no outbox uma vez (varredura repetida não repete)", async () => {
    const { order } = await seedClientePedido("DLD");
    const before = await idsDe("order.entrega_atrasada");
    const input = {
      order: { id: order!.id, number: order!.number, customerId: order!.customerId, status: "enviado", totalCents: order!.totalCents },
      toStatus: "enviado",
      shipment: { carrier: "Correios", trackingCode: "DLD123BR" },
    };
    expect(await notifyCustomerDeliveryDelayed(db, config, input)).toBe(true);
    expect(await notifyCustomerDeliveryDelayed(db, config, input)).toBe(false);
    const created = await novasNotificacoes("order.entrega_atrasada", before);
    expect(created).toHaveLength(1);
    expect(created[0]!.body).toContain(order!.number);
    await db.delete(schema.notifications).where(eq(schema.notifications.id, created[0]!.id));
  });

  it("applyTrackingUpdate: exceção (undelivered) alerta o cliente; reenvio do mesmo status não repete", async () => {
    const { order } = await seedClientePedido("WHK");
    const [shipment] = await db
      .insert(schema.shipments)
      .values({
        orderId: order!.id,
        carrier: "Correios PAC",
        trackingCode: "WHK123BR",
        provider: "melhor_envio",
        providerOrderId: `cart-whk-${TAG}`,
        externalStatus: "posted",
        shippedAt: new Date(),
        estimatedDays: 5,
      } as any)
      .returning();
    const before = await idsDe("order.entrega_problema");

    await applyTrackingUpdate(db, shipment!, { rawStatus: "undelivered", source: "webhook" });
    await applyTrackingUpdate(db, shipment!, { rawStatus: "undelivered", source: "webhook" });

    const created = await novasNotificacoes("order.entrega_problema", before);
    const mine = created.filter((r: any) => (r.body ?? "").includes(order!.number));
    expect(mine).toHaveLength(1);
    await db.delete(schema.notifications).where(eq(schema.notifications.id, mine[0]!.id));
  });

  it("applyTrackingUpdate: prazo estourado sem entrega alerta atraso uma única vez (sync repetido)", async () => {
    const { order } = await seedClientePedido("OVD");
    const [shipment] = await db
      .insert(schema.shipments)
      .values({
        orderId: order!.id,
        carrier: "Correios PAC",
        trackingCode: "OVD123BR",
        provider: "melhor_envio",
        providerOrderId: `cart-ovd-${TAG}`,
        externalStatus: "posted",
        shippedAt: new Date(Date.now() - 10 * 86_400_000),
        estimatedDays: 3,
      } as any)
      .returning();
    const before = await idsDe("order.entrega_atrasada");

    // Status inalterado (sync sem mudança) mas prazo já estourou: alerta na 1ª,
    // silêncio nas seguintes (dedup), sem job novo — encaixe no sync existente.
    await applyTrackingUpdate(db, shipment!, { rawStatus: "posted", source: "sync" });
    await applyTrackingUpdate(db, shipment!, { rawStatus: "posted", source: "sync" });

    const created = await novasNotificacoes("order.entrega_atrasada", before);
    const mine = created.filter((r: any) => (r.body ?? "").includes(order!.number));
    expect(mine).toHaveLength(1);
    await db.delete(schema.notifications).where(eq(schema.notifications.id, mine[0]!.id));
  });
});
