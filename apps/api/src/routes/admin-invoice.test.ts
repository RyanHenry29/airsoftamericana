// language: TS, file: apps/api/src/routes/admin-invoice.test.ts, target: vitest + PGlite
/**
 * PED-06 — NF-e manual anexada ao pedido pelo admin
 * (PATCH /api/admin/orders/:id/invoice): chave de 44 dígitos e URL
 * validadas, persistidas e auditadas.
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
const VALID_KEY = "35241227019653000100550010000012341000012340"; // 44 dígitos

let db: Db;
let app: Awaited<ReturnType<typeof createServer>>;
let admin: { token: string; csrf: string };
let viewer: { token: string; csrf: string };

function headers(who: { token: string; csrf: string }) {
  return {
    cookie: `${ADMIN_SESSION_COOKIE}=${who.token}`,
    "x-csrf-token": who.csrf,
    "content-type": "application/json",
  };
}

async function seedOrder() {
  const suffix = Math.random().toString(36).slice(2, 8);
  const [cust] = await db
    .insert(schema.customers)
    .values({ name: "NF Tester", email: `nf-${RUN}-${suffix}@t.local`, passwordHash: await hashPassword("Senha123!") } as any)
    .returning();
  const [order] = await db
    .insert(schema.orders)
    .values({
      number: `NF${suffix}`.toUpperCase(),
      customerId: cust!.id,
      status: "pagamento_aprovado",
      subtotalCents: 5000,
      totalCents: 5000,
      addressJson: { recipient: "Tester" },
      termsVersion: "1.0",
    } as any)
    .returning();
  return order!;
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
  const mk = async (role: string, tag: string) => {
    const [u] = await db
      .insert(schema.users)
      .values({ email: `${tag}-${RUN}@t.local`, passwordHash: await hashPassword("Senha123!"), name: tag, role, active: true, mfaEnabled: true })
      .returning();
    const s = await createSession(db, { userId: u!.id, mfaVerified: true });
    return { token: s.token, csrf: csrfTokenFor(s.token) };
  };
  admin = await mk("superadmin", "nf-admin");
  viewer = await mk("somente-leitura", "nf-viewer");
  app = await createServer();
  await app.ready();
});

afterAll(async () => {
  await app?.close();
});

describe("NF-e manual no pedido (PED-06)", () => {
  it("grava chave e URL validadas no pedido", async () => {
    const order = await seedOrder();
    const res = await app.inject({
      method: "PATCH",
      url: `/api/admin/orders/${order.id}/invoice`,
      headers: headers(admin),
      payload: { invoiceKey: VALID_KEY, invoiceUrl: "https://nf.example.test/35241227019653000100550010000012341000012340" },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().order.invoiceKey).toBe(VALID_KEY);

    const [row] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect((row as any).invoiceKey).toBe(VALID_KEY);
    expect((row as any).invoiceUrl).toContain("nf.example.test");
  });

  it("chave fora dos 44 dígitos é recusada (400) sem gravar", async () => {
    const order = await seedOrder();
    const res = await app.inject({
      method: "PATCH",
      url: `/api/admin/orders/${order.id}/invoice`,
      headers: headers(admin),
      payload: { invoiceKey: "123" },
    });
    expect(res.statusCode, res.body).toBe(400);
    const [row] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    expect((row as any).invoiceKey).toBeNull();
  });

  it("perfil somente-leitura não anexa NF-e (403)", async () => {
    const order = await seedOrder();
    const res = await app.inject({
      method: "PATCH",
      url: `/api/admin/orders/${order.id}/invoice`,
      headers: headers(viewer),
      payload: { invoiceKey: VALID_KEY },
    });
    expect(res.statusCode, res.body).toBe(403);
  });
});
