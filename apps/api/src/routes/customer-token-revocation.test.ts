// language: TS, file: apps/api/src/routes/customer-token-revocation.test.ts, target: vitest
// 1) Revogação: após o reset gravar password_changed_at, JWT com iat
//    anterior recebe 401 (GET/PUT /api/auth/me); login novo volta a valer.
// 2) CSRF pela Origin nas mutações da loja: Origin estranha => 403;
//    localhost:3000 (dev, via proxy) e sem Origin passam da guarda.
import { describe, it, expect, beforeAll } from "vitest";
import fastify from "fastify";
import fastifyCookie from "@fastify/cookie";
import { eq } from "drizzle-orm";
import { routes } from "./index.js";
import { config } from "../config.js";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import { hashPassword, verifyPasswordDetailed } from "../lib/crypto.js";
import { verifyJwt } from "../middleware/auth.js";
import { createPasswordReset, consumePasswordReset } from "../services/password-reset.js";

let db: any;
let customerId = "";

const EMAIL = `revogacao-${Date.now()}@airsoftamericana.com.br`;
const PASSWORD = "SenhaForte123!";
const NEW_PASSWORD = "NovaSenha456!";

const cfg = { ...config, AUTH_LOGIN_MAX: 100 } as typeof config;

async function buildApp() {
  const instance = fastify();
  await instance.register(fastifyCookie);
  await routes(instance, cfg, db);
  await instance.ready();
  return instance;
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
  const rows = await db
    .insert(schema.customers)
    .values({ name: "Cliente Revogação", email: EMAIL, passwordHash: await hashPassword(PASSWORD) })
    .returning();
  customerId = rows[0].id;
});

async function login(app: any, ip: string, password = PASSWORD): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    remoteAddress: ip,
    headers: { "content-type": "application/json" },
    payload: { email: EMAIL, password },
  });
  expect(res.statusCode, res.body).toBe(200);
  const raw = res.headers["set-cookie"];
  const list = Array.isArray(raw) ? raw : [raw];
  const cookie = list.find((c: string) => c.startsWith("aa_customer=")) ?? "";
  const token = cookie.slice("aa_customer=".length).split(";")[0] ?? "";
  expect(token).toBeTruthy();
  return token;
}

/** Espera a virada do próximo segundo (iat tem resolução de 1s). */
async function waitNextSecond(): Promise<void> {
  const msIntoSecond = Date.now() % 1000;
  await new Promise((resolve) => setTimeout(resolve, 1000 - msIntoSecond + 120));
}

const cookieOf = (token: string) => ({ cookie: `aa_customer=${token}` });

describe("revogação de JWT após reset (password_changed_at)", () => {
  it("token emitido antes da troca recebe 401; login posterior volta a funcionar", async () => {
    const app = await buildApp();
    const tokenOld = await login(app, "10.21.0.1");
    const payload = await verifyJwt(tokenOld);
    expect(payload.iat).toBeTruthy();

    const meOk = await app.inject({ method: "GET", url: "/api/auth/me", headers: cookieOf(tokenOld) });
    expect(meOk.statusCode).toBe(200);
    expect(meOk.json().customer.email).toBe(EMAIL);

    // Simula o instante gravado pelo consumePasswordReset: 1s após a emissão.
    await db
      .update(schema.customers)
      .set({ passwordChangedAt: new Date((payload.iat! + 1) * 1000) })
      .where(eq(schema.customers.id, customerId));

    const meRevoked = await app.inject({ method: "GET", url: "/api/auth/me", headers: cookieOf(tokenOld) });
    expect(meRevoked.statusCode).toBe(401);

    const putRevoked = await app.inject({
      method: "PUT",
      url: "/api/auth/me",
      headers: cookieOf(tokenOld),
      payload: { name: "Nome Trocado" },
    });
    expect(putRevoked.statusCode).toBe(401);

    await waitNextSecond();
    const tokenNew = await login(app, "10.21.0.2");
    const meNew = await app.inject({ method: "GET", url: "/api/auth/me", headers: cookieOf(tokenNew) });
    expect(meNew.statusCode).toBe(200);
    await app.close();
  });

  it("consumePasswordReset grava passwordChangedAt e troca a senha", async () => {
    const before = Date.now();
    const { token } = await createPasswordReset(db, { customerId });
    const result = await consumePasswordReset(db, { token, newPassword: NEW_PASSWORD });
    expect(result.ok).toBe(true);

    const row = (await db.select().from(schema.customers).where(eq(schema.customers.id, customerId)))[0];
    expect(row.passwordChangedAt).toBeInstanceOf(Date);
    expect(row.passwordChangedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(row.passwordChangedAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    expect((await verifyPasswordDetailed(NEW_PASSWORD, row.passwordHash)).ok).toBe(true);
    expect((await verifyPasswordDetailed(PASSWORD, row.passwordHash)).ok).toBe(false);
  });
});

describe("CSRF de cliente pela Origin (rotas reais)", () => {
  const UNKNOWN_VARIANT = "00000000-0000-4000-8000-000000000001";

  it("POST /api/cart/items com Origin estranha: 403", async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/api/cart/items",
      remoteAddress: "10.21.1.1",
      headers: { origin: "https://evil.example" },
      payload: { variantId: UNKNOWN_VARIANT, quantity: 1 },
    });
    expect(res.statusCode).toBe(403);
    await app.close();
  });

  it("POST /api/cart/items com Origin localhost:3000 (dev) e sem Origin passam da guarda", async () => {
    const app = await buildApp();
    const dev = await app.inject({
      method: "POST",
      url: "/api/cart/items",
      remoteAddress: "10.21.1.2",
      headers: { origin: "http://localhost:3000" },
      payload: { variantId: UNKNOWN_VARIANT, quantity: 1 },
    });
    // Passou da guarda e caiu no handler (variante inexistente => 404).
    expect(dev.statusCode).toBe(404);
    const noOrigin = await app.inject({
      method: "POST",
      url: "/api/cart/items",
      remoteAddress: "10.21.1.3",
      payload: { variantId: UNKNOWN_VARIANT, quantity: 1 },
    });
    expect(noOrigin.statusCode).toBe(404);
    await app.close();
  });

  it("POST /api/checkout com Origin estranha: 403 (antes de qualquer handler)", async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/api/checkout",
      remoteAddress: "10.21.1.4",
      headers: { origin: "https://evil.example" },
      payload: {},
    });
    expect(res.statusCode).toBe(403);
    await app.close();
  });

  it("GET /api/cart com Origin estranha não é barrado (método seguro fora do escopo)", async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: "GET",
      url: "/api/cart",
      remoteAddress: "10.21.1.5",
      headers: { origin: "https://evil.example" },
    });
    expect(res.statusCode).toBe(200);
    await app.close();
  });
});
