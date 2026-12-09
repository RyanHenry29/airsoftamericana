// language: TS, file: apps/api/src/routes/orders-delivery.test.ts, target: vitest
// O cartão "Entrega atrasada"/"problema na entrega" do painel abre
// /orders?delivery=...; a lista precisa devolver exatamente esses pedidos
// (status enviado + prazo estourado/evento de exceção), não todo "enviado".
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
import { routes } from "./index.js";

let db: any;
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const testConfig = {
  API_PORT: 4321, API_HOST: "127.0.0.1", NODE_ENV: "test", DATABASE_URL: "", JWT_SECRET: "test-secret-do-not-use-in-production",
  GATEWAY_SECRETS_KEY: "", STORE_URL: "http://localhost:3000", ADMIN_URL: "http://localhost:3001", STORE_NAME: "Airsoft Americana",
  STORE_WHATSAPP: "", GATEWAY_ACTIVE: "sandbox", LOG_LEVEL: "silent", MERCADOPAGO_ACCESS_TOKEN: "", PAGBANK_API_KEY: "",
  CIELO_CLIENT_ID: "", CIELO_CLIENT_SECRET: "", AUTH_LOGIN_MAX: 5, AUTH_LOGIN_WINDOW_MS: 60_000, AUTH_LOGIN_BLOCK_MS: 15 * 60_000,
  AUTH_REGISTER_MAX: 3, AUTH_REGISTER_WINDOW_MS: 60 * 60_000, AUTH_REGISTER_BLOCK_MS: 24 * 60 * 60_000, AUTH_ADMIN_MAX: 10,
  AUTH_ADMIN_WINDOW_MS: 60_000, AUTH_ADMIN_BLOCK_MS: 15 * 60_000, RATE_LIMIT_MAX: 600, RATE_LIMIT_WINDOW_MS: 60_000,
  CF_ACCESS_TEAM_DOMAIN: "", CF_ACCESS_AUD: "",
} as any;

async function buildApp() {
  const app = fastify({ bodyLimit: 4 * 1024 * 1024 });
  await app.register(cookie);
  app.decorate("db", db);
  app.addHook("preHandler", async (req) => {
    if (req.url.startsWith("/api/admin")) await authMiddleware(req as any);
  });
  app.addHook("preHandler", csrfGuard);
  await routes(app, testConfig, db);
  await app.ready();
  return app;
}

async function makeAuthed(role: string) {
  const email = `deliv-${role}-${RUN}-${Math.random().toString(36).slice(2)}@t.local`;
  const [u] = await db
    .insert(schema.users)
    .values({ email, passwordHash: await hashPassword("Senha123!"), name: role, role, active: true, mfaEnabled: true })
    .returning();
  const s = await createSession(db, { userId: u.id, mfaVerified: true });
  return { userId: u.id, token: s.token };
}

async function seedShipped(opts: { number: string; shippedDaysAgo: number | null; estimatedDays: number | null; event?: string }) {
  const [customer] = await db
    .insert(schema.customers)
    .values({ name: "Cliente Entrega", email: `deliv-${opts.number}-${RUN}@t.local` } as any)
    .returning();
  const [order] = await db
    .insert(schema.orders)
    .values({
      number: opts.number,
      customerId: customer!.id,
      status: "enviado",
      subtotalCents: 5000,
      totalCents: 5000,
      paymentMethod: "pix",
      addressJson: { recipient: "Cliente Entrega", zip: "13000000" },
    } as any)
    .returning();
  const [shipment] = await db
    .insert(schema.shipments)
    .values({
      orderId: order!.id,
      carrier: "Correios",
      shippedAt: opts.shippedDaysAgo == null ? null : new Date(Date.now() - opts.shippedDaysAgo * 24 * 60 * 60 * 1000),
      estimatedDays: opts.estimatedDays,
    } as any)
    .returning();
  if (opts.event) {
    await db.insert(schema.shippingEvents).values({ shipmentId: shipment!.id, status: opts.event, description: "teste" } as any);
  }
  return order!;
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

describe("lista de pedidos: filtros de entrega do painel", () => {
  it("overdue traz só enviado com prazo estourado; problem traz só com evento de exceção", async () => {
    const app = await buildApp();
    const sa = await makeAuthed("superadmin");

    // Atrasado E com problema: aparece nos dois filtros.
    const suffix = RUN.slice(-6);
    const overdue = await seedShipped({ number: `DOV-${suffix}`, shippedDaysAgo: 10, estimatedDays: 3, event: "exception" });
    // Enviado dentro do prazo e sem exceção: não aparece em nenhum.
    const emDia = await seedShipped({ number: `DOK-${suffix}`, shippedDaysAgo: 1, estimatedDays: 5 });
    // Atrasado sem evento de exceção: só no overdue. Ganha uma segunda
    // etiqueta (reenvio) e mesmo assim precisa aparecer uma única vez.
    const soAtrasado = await seedShipped({ number: `DLT-${suffix}`, shippedDaysAgo: 8, estimatedDays: 2 });
    await db.insert(schema.shipments).values({
      orderId: soAtrasado.id,
      carrier: "Correios",
      shippedAt: new Date(Date.now() - 9 * 24 * 60 * 60 * 1000),
      estimatedDays: 1,
    } as any);

    const overdueRes = await app.inject({ method: "GET", url: "/api/admin/orders?delivery=overdue", cookies: { aa_session: sa.token } });
    expect(overdueRes.statusCode, overdueRes.body).toBe(200);
    const overdueNumbers = overdueRes.json().items.map((o: any) => o.number);
    expect(overdueNumbers).toContain(overdue.number);
    expect(overdueNumbers).toContain(soAtrasado.number);
    expect(overdueNumbers.filter((n: string) => n === soAtrasado.number)).toHaveLength(1);
    expect(overdueNumbers).not.toContain(emDia.number);

    const problemRes = await app.inject({ method: "GET", url: "/api/admin/orders?delivery=problem", cookies: { aa_session: sa.token } });
    expect(problemRes.statusCode, problemRes.body).toBe(200);
    const problemNumbers = problemRes.json().items.map((o: any) => o.number);
    expect(problemNumbers).toContain(overdue.number);
    expect(problemNumbers).not.toContain(emDia.number);
    expect(problemNumbers).not.toContain(soAtrasado.number);

    // Sem filtro, a lista continua completa.
    const all = await app.inject({ method: "GET", url: "/api/admin/orders", cookies: { aa_session: sa.token } });
    const allNumbers = all.json().items.map((o: any) => o.number);
    expect(allNumbers).toEqual(expect.arrayContaining([overdue.number, emDia.number, soAtrasado.number]));

    await app.close();
  });
});
