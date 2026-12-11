// language: TS, file: apps/api/src/routes/storefront-track-limit.test.ts, target: vitest
// Consulta pública de rastreio sem limite vira oráculo de "número + e-mail".
// O balde é por IP: 20 consultas na janela, 429 na 21ª, sem afetar outro IP.
import { describe, it, expect, beforeAll } from "vitest";
import fastify from "fastify";
import cookie from "@fastify/cookie";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { routes } from "./index.js";

let db: any;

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
  await routes(app, testConfig, db);
  await app.ready();
  return app;
}

beforeAll(async () => {
  // O teste forja x-real-ip por IP: liga o gate de proxy explicitamente
  // (em produção quem liga é a borda da Vercel via VERCEL=1).
  process.env.TRUST_PROXY_HEADERS = "1";
  db = await getDb();
  await migrate(db);
});

describe("rastreamento público — limite por IP", () => {
  it("21ª consulta do mesmo IP recebe 429 com retry-after; outro IP segue livre", async () => {
    const app = await buildApp();
    const ip = { "x-real-ip": "203.0.113.77" };
    // Consultas inválidas também contam: o limite roda antes da validação.
    for (let i = 0; i < 20; i += 1) {
      const res = await app.inject({ method: "GET", url: "/api/store/orders/track", headers: ip });
      expect(res.statusCode, `consulta ${i + 1}: ${res.body}`).toBe(400);
    }

    const blocked = await app.inject({ method: "GET", url: "/api/store/orders/track", headers: ip });
    expect(blocked.statusCode, blocked.body).toBe(429);
    expect(blocked.json().error.code).toBe("rate_limited");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);

    const otherIp = await app.inject({
      method: "GET",
      url: "/api/store/orders/track",
      headers: { "x-real-ip": "203.0.113.78" },
    });
    expect(otherIp.statusCode, otherIp.body).toBe(400);
    await app.close();
  });
});
