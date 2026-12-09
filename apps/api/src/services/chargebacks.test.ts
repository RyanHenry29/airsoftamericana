// language: TS, file: apps/api/src/services/chargebacks.test.ts, target: vitest
// O cartão "Chargebacks com prazo próximo" do painel abre
// /chargebacks?due=7d. A lista precisa devolver exatamente o mesmo conjunto
// do cartão: disputa em aberto com respondBy dentro de 7 dias.
import { describe, it, expect, beforeAll } from "vitest";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import { listChargebacks } from "./chargebacks.js";

let db: any;
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const DAY = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

describe("lista de chargebacks: filtro de prazo do painel", () => {
  it("dueSoon traz só disputa em aberto com resposta nos próximos 7 dias ou vencida", async () => {
    const [customer] = await db
      .insert(schema.customers)
      .values({ name: "Cliente Disputa", email: `cb-${RUN}@t.local` } as any)
      .returning();
    const [order] = await db
      .insert(schema.orders)
      .values({
        number: `CB${RUN.slice(-8).toUpperCase()}`,
        customerId: customer!.id,
        status: "pagamento_aprovado",
        subtotalCents: 1000,
        totalCents: 1000,
        paymentMethod: "pix",
        addressJson: { recipient: "Cliente Disputa", zip: "13000000" },
      } as any)
      .returning();

    // O banco migrado mantém payment_id NOT NULL (a coluna do schema é
    // nullable, mas a migração não afrouxou) — toda disputa exige pagamento.
    const [payment] = await db
      .insert(schema.payments)
      .values({
        orderId: order!.id,
        provider: "sandbox",
        method: "pix",
        status: "chargeback",
        amountCents: 1000,
        providerTransactionId: `CB-PAY-${RUN}`,
      } as any)
      .returning();

    const base = {
      orderId: order!.id,
      paymentId: payment!.id,
      provider: "sandbox",
      gateway: "sandbox",
      amountCents: 1000,
      notifiedAt: new Date(),
    };
    const seed = (suffix: string, extra: Record<string, unknown>) =>
      db
        .insert(schema.chargebacks)
        .values({ ...base, providerDisputeId: `CB-${suffix}-${RUN}`, ...extra } as any)
        .returning();

    const [urgente] = await seed("urgente", { status: "notificado", respondBy: new Date(Date.now() + 2 * DAY) });
    const [longe] = await seed("longe", { status: "notificado", respondBy: new Date(Date.now() + 10 * DAY) });
    const [resolvido] = await seed("ganho", { status: "ganho", respondBy: new Date(Date.now() + DAY) });
    const [semPrazo] = await seed("semprazo", { status: "em_analise", respondBy: null });
    // Já vencido continua sendo urgente (prazo passou, precisa de ação).
    const [vencido] = await seed("vencido", { status: "documentacao_pendente", respondBy: new Date(Date.now() - DAY) });

    const due = await listChargebacks(db, { dueSoon: true });
    const ids = due.map((c: any) => c.id);
    expect(ids).toContain(urgente.id);
    expect(ids).toContain(vencido.id);
    expect(ids).not.toContain(longe.id);
    expect(ids).not.toContain(resolvido.id);
    expect(ids).not.toContain(semPrazo.id);

    // Filtro por status continua funcionando sozinho e combinado.
    const ganho = await listChargebacks(db, { status: "ganho" });
    expect(ganho.map((c: any) => c.id)).toContain(resolvido.id);
    expect(ganho.map((c: any) => c.id)).not.toContain(urgente.id);

    // A suíte roda em paralelo no mesmo banco: outros testes podem ter
    // disputas "notificado" dentro do prazo. A asserção é sobre os NOSSOS ids.
    const combinado = await listChargebacks(db, { status: "notificado", dueSoon: true });
    expect(combinado.map((c: any) => c.id)).toContain(urgente.id);
    expect(combinado.map((c: any) => c.id)).not.toContain(longe.id);
    expect(combinado.map((c: any) => c.id)).not.toContain(resolvido.id);
    expect(combinado.every((c: any) => c.status === "notificado")).toBe(true);

    // Sem filtro, a lista continua completa.
    const all = await listChargebacks(db);
    expect(all.length).toBeGreaterThanOrEqual(5);
  });
});
