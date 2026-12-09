// language: TS, target: vitest
// Detalhe do pedido no admin: uma tela para responder "por que este pedido
// está parado?" — itens, pagamento, histórico e próximos passos válidos.
import { describe, it, expect, beforeAll } from "vitest";
import fastify from "fastify";
import cookie from "@fastify/cookie";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import { hashPassword } from "../lib/crypto.js";
import { createSession } from "../services/sessions.js";
import { csrfGuard } from "../lib/csrf.js";
import { authMiddleware } from "../middleware/auth.js";
import { registerAdminRoutes } from "./admin.js";

let db: any;
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function makeAuthed(role: string) {
  const email = `ord-${role}-${RUN}-${Math.random().toString(36).slice(2)}@t.local`;
  const [u] = await db
    .insert(schema.users)
    .values({ email, passwordHash: await hashPassword("Senha123!"), name: role, role, active: true, mfaEnabled: true })
    .returning();
  const s = await createSession(db, { userId: u.id, mfaVerified: true });
  return { userId: u.id, token: s.token };
}

async function buildApp() {
  const app = fastify({ bodyLimit: 4 * 1024 * 1024 });
  await app.register(cookie);
  app.decorate("db", db);
  app.addHook("preHandler", async (req) => {
    if (req.url.startsWith("/api/admin")) await authMiddleware(req as any);
  });
  app.addHook("preHandler", csrfGuard);
  registerAdminRoutes(app, db);
  await app.ready();
  return app;
}

async function seedOrder(status: string) {
  const [customer] = await db
    .insert(schema.customers)
    .values({
      name: "Cliente Detalhe",
      email: `detail-${RUN}-${Math.random().toString(36).slice(2, 6)}@t.local`,
      cpf: "40856273848",
      phone: "19984504992",
    } as any)
    .returning();
  const [order] = await db
    .insert(schema.orders)
    .values({
      number: `DET-${RUN.slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
      customerId: customer!.id,
      status,
      subtotalCents: 10000,
      totalCents: 10000,
      paymentMethod: "pix",
      addressJson: { recipient: "Cliente Detalhe", street: "Rua A", number: "10", city: "Americana", state: "SP", zip: "13465000" },
    } as any)
    .returning();
  await db.insert(schema.orderItems).values({
    orderId: order!.id,
    variantId: order!.id,
    sku: `DET-${RUN}`,
    name: "Réplica de teste",
    quantity: 2,
    unitPriceCents: 5000,
    totalCents: 10000,
  } as any);
  await db.insert(schema.orderStatusHistory).values({
    orderId: order!.id,
    fromStatus: null,
    toStatus: status,
    reason: "Pedido criado no teste",
    actorType: "system",
  } as any);
  return order!;
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

describe("detalhe do pedido (admin)", () => {
  it("sem sessão: 401", async () => {
    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/admin/orders/00000000-0000-0000-0000-000000000000" });
    expect(res.statusCode, res.body).toBe(401);
    await app.close();
  });

  it("pedido inexistente: 404 com código", async () => {
    const app = await buildApp();
    const sa = await makeAuthed("superadmin");
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/orders/00000000-0000-0000-0000-000000000000",
      cookies: { aa_session: sa.token },
    });
    expect(res.statusCode, res.body).toBe(404);
    expect(res.json().error.code).toBe("not_found");
    await app.close();
  });

  it("devolve itens, histórico mascarado e transições válidas do status", async () => {
    const app = await buildApp();
    const sa = await makeAuthed("superadmin");
    const order = await seedOrder("pagamento_aprovado");
    const res = await app.inject({
      method: "GET",
      url: `/api/admin/orders/${order.id}`,
      cookies: { aa_session: sa.token },
    });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.order.number).toBe(order.number);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ sku: `DET-${RUN}`, quantity: 2, totalCents: 10000 });
    expect(body.history.length).toBeGreaterThan(0);
    // Dados pessoais mascarados por padrão, mesmo para superadmin.
    expect(body.customer.cpf).toBe("***.***.***-48");
    expect(body.customer.phone).toContain("****");
    expect(res.body).not.toContain("40856273848");
    // Próximos passos vêm da máquina de estados, não de lista inventada na tela.
    expect(body.allowedTransitions).toEqual(expect.arrayContaining(["separacao", "cancelado"]));
    expect(body.allowedTransitions).not.toContain("entregue");
    await app.close();
  });

  it("RBAC: papel sem orders:read recebe 403", async () => {
    const app = await buildApp();
    const marketing = await makeAuthed("marketing");
    const order = await seedOrder("separacao");
    const res = await app.inject({
      method: "GET",
      url: `/api/admin/orders/${order.id}`,
      cookies: { aa_session: marketing.token },
    });
    expect(res.statusCode, res.body).toBe(403);
    await app.close();
  });
});
