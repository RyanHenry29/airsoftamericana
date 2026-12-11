// language: TS, file: apps/api/src/security-hardening.test.ts, target: vitest
/**
 * Regressão de segurança — endurecimento do runtime (2026-11-28).
 *
 * Defeitos cobertos (achados da auditoria, com prova dinâmica):
 *   1. CSRF: só 4 das 68 mutações de `/api/admin` conferiam o token. Agora a
 *      guarda é global (hook `preHandler`).
 *   2. CORS: o handler refletia QUALQUER `Origin` com `credentials: true` e o
 *      Fastify usava `origin: true`. Agora a lista é fechada.
 *   3. Rate limit: o caminho de produção (handler cru) não tinha limite de
 *      login/cadastro/Google.
 *   4. Corpo da requisição sem teto no handler cru.
 *   5. Erro interno do banco vazando para o cliente.
 *
 * O teste fala com o runtime REAL: o app Fastify montado por `createServer()`
 * e o handler cru da Vercel por HTTP — não uma réplica do wiring.
 */
import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createServer, apiErrorHandler } from "../index.js";
import handler from "../index.js";
import { getDb, schema } from "./db/index.js";
import { migrate } from "./db/migrate.js";
import { hashPassword } from "./lib/crypto.js";
import { csrfTokenFor } from "./lib/csrf.js";
import { createSession, ADMIN_SESSION_COOKIE } from "./services/sessions.js";

let app: Awaited<ReturnType<typeof createServer>>;
let rawServer: http.Server;
let rawBase = "";

let sessionToken = "";

beforeAll(async () => {
  // Estes testes forjam x-real-ip como uma borda faria: opt-in explícito do
  // gate de proxy (em produção quem liga é a Vercel via VERCEL=1).
  process.env.TRUST_PROXY_HEADERS = "1";
  const db = await getDb();
  await migrate(db);

  const [user] = await db
    .insert(schema.users)
    .values({
      email: `sec-${Date.now()}@test.local`,
      passwordHash: await hashPassword("Senha123!"),
      name: "Segurança",
      role: "superadmin",
      active: true,
      mfaEnabled: true,
    })
    .returning();
  const session = await createSession(db, { userId: user!.id, mfaVerified: true });
  sessionToken = session.token;

  app = await createServer();
  await app.ready();

  rawServer = http.createServer((req, res) => {
    void handler(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      if (!res.writableEnded) res.end();
    });
  });
  await new Promise<void>((resolve) => rawServer.listen(0, "127.0.0.1", resolve));
  const address = rawServer.address() as { port: number };
  rawBase = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => rawServer.close(() => resolve()));
  await app.close();
  delete process.env.CORS_ORIGINS;
});

describe("CSRF — guarda global nas mutações do painel", () => {
  it("mutação de /api/admin sem token é recusada (403)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/coupons",
      cookies: { [ADMIN_SESSION_COOKIE]: sessionToken },
      payload: { code: `SEC${Date.now()}`, kind: "percentual", value: 10 },
    });
    expect(res.statusCode).toBe(403);
    expect(String(res.json().error?.message ?? "")).toMatch(/csrf/i);
  });

  it("mutação de /api/admin com token válido é aceita", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/coupons",
      cookies: { [ADMIN_SESSION_COOKIE]: sessionToken },
      headers: { "x-csrf-token": csrfTokenFor(sessionToken) },
      payload: { code: `SEC${Date.now()}`, kind: "percentual", value: 10 },
    });
    expect(res.statusCode, res.body).toBe(201);
  });

  it("leitura de /api/admin não exige token", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/coupons",
      cookies: { [ADMIN_SESSION_COOKIE]: sessionToken },
    });
    expect(res.statusCode).toBe(200);
  });

  it("token inválido é recusado", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/coupons",
      cookies: { [ADMIN_SESSION_COOKIE]: sessionToken },
      headers: { "x-csrf-token": "token-falso" },
      payload: { code: `SEC${Date.now()}`, kind: "percentual", value: 10 },
    });
    expect(res.statusCode).toBe(403);
  });
});

describe("CORS — lista fechada", () => {
  it("origem arbitrária NÃO recebe access-control-allow-origin (Fastify)", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/healthz",
      headers: { origin: "https://attacker.invalid" },
    });
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("origem autorizada recebe o header ecoado (Fastify)", async () => {
    process.env.CORS_ORIGINS = "https://painel.airsoftamericana.com.br";
    const res = await app.inject({
      method: "GET",
      url: "/healthz",
      headers: { origin: "https://painel.airsoftamericana.com.br" },
    });
    expect(res.headers["access-control-allow-origin"]).toBe("https://painel.airsoftamericana.com.br");
  });

  it("origem arbitrária NÃO recebe ACAO no handler cru", async () => {
    const res = await fetch(`${rawBase}/`, { headers: { origin: "https://attacker.invalid" } });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  });

  it("preflight de origem arbitrária não devolve ACAO (handler cru)", async () => {
    const res = await fetch(`${rawBase}/api/auth/login`, {
      method: "OPTIONS",
      headers: { origin: "https://attacker.invalid" },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("origem autorizada é ecoada no handler cru", async () => {
    process.env.CORS_ORIGINS = "https://loja.airsoftamericana.com.br";
    const res = await fetch(`${rawBase}/`, { headers: { origin: "https://loja.airsoftamericana.com.br" } });
    expect(res.headers.get("access-control-allow-origin")).toBe("https://loja.airsoftamericana.com.br");
  });
});

describe("Rate limit no caminho de produção (handler cru)", () => {
  it("login estoura o limite e responde 429 com retry-after", async () => {
    const ip = `10.0.0.${Math.floor(Math.random() * 200) + 20}`;
    let ultimo: Response | null = null;
    for (let i = 0; i < 8; i++) {
      ultimo = await fetch(`${rawBase}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": ip },
        body: JSON.stringify({ email: "inexistente@test.local", password: "errada" }),
      });
      if (ultimo.status === 429) break;
    }
    expect(ultimo!.status).toBe(429);
    expect(Number(ultimo!.headers.get("retry-after"))).toBeGreaterThan(0);
    const body = (await ultimo!.json()) as { error: { code: string } };
    expect(body.error.code).toBe("rate_limited");
  });

  it("o limite é por IP: outro IP não é bloqueado", async () => {
    const res = await fetch(`${rawBase}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "10.99.99.99" },
      body: JSON.stringify({ email: "inexistente@test.local", password: "errada" }),
    });
    expect(res.status).not.toBe(429);
  });
});

describe("Corpo da requisição sem teto", () => {
  it("payload acima de 256 KB responde 413", async () => {
    const grande = JSON.stringify({ email: "a@test.local", password: "x".repeat(300 * 1024) });
    const res = await fetch(`${rawBase}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "10.50.50.50" },
      body: grande,
    });
    expect(res.status).toBe(413);
  });
});

describe("Erro interno não vaza para o cliente", () => {
  it("erro 500 devolve mensagem genérica, sem a consulta do banco", () => {
    const erro = Object.assign(new Error('Failed query: select "id", "name" from "products"'), {
      statusCode: 500,
    });
    let status = 0;
    let corpo: unknown = null;
    apiErrorHandler(
      erro,
      { method: "GET", url: "/api/store/products" },
      {
        status: (code: number) => {
          status = code;
          return { send: (body: unknown) => (corpo = body) };
        },
      },
    );
    expect(status).toBe(500);
    const texto = JSON.stringify(corpo);
    expect(texto).not.toContain("select");
    expect(texto).not.toContain("products");
    expect(texto).toContain("internal_error");
  });

  it("erro de aplicação (< 500) preserva código e mensagem", () => {
    const erro = Object.assign(new Error("Marca inválida"), { statusCode: 400, code: "invalid_input" });
    let status = 0;
    let corpo: { error: { code: string; message: string } } | null = null;
    apiErrorHandler(
      erro,
      { method: "POST", url: "/api/admin/brands" },
      {
        status: (code: number) => {
          status = code;
          return { send: (body: unknown) => (corpo = body as never) };
        },
      },
    );
    expect(status).toBe(400);
    expect(corpo!.error.code).toBe("invalid_input");
    expect(corpo!.error.message).toBe("Marca inválida");
  });
});

describe("CSRF — o painel envia o token em toda mutação", () => {
  it("a rota /api/admin/csrf devolve o token ligado ao cookie da sessão", async () => {
    const db = await getDb();
    const [user] = await db
      .insert(schema.users)
      .values({
        email: `csrf-${Date.now()}@test.local`,
        passwordHash: await hashPassword("Senha123!"),
        name: "CSRF",
        role: "superadmin",
        active: true,
        mfaEnabled: true,
      })
      .returning();
    const session = await createSession(db, { userId: user!.id, mfaVerified: true });
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/csrf",
      cookies: { [ADMIN_SESSION_COOKIE]: session.token },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().token).toBe(csrfTokenFor(session.token));

    // E o token devolvido é aceito na mutação — o fluxo do painel funciona.
    const mut = await app.inject({
      method: "POST",
      url: "/api/admin/coupons",
      cookies: { [ADMIN_SESSION_COOKIE]: session.token },
      headers: { "x-csrf-token": res.json().token as string },
      payload: { code: `CSRF${Date.now()}`, kind: "percentual", value: 5 },
    });
    expect(mut.statusCode, mut.body).toBe(201);
  });
});

describe("Higiene do banco de teste", () => {
  it("os cupons de teste podem ser limpos", async () => {
    const db = await getDb();
    const rows = await db.select().from(schema.coupons);
    for (const row of rows) {
      if (row.code.startsWith("SEC") || row.code.startsWith("CSRF")) {
        await db.delete(schema.coupons).where(eq(schema.coupons.id, row.id));
      }
    }
    expect(true).toBe(true);
  });
});
