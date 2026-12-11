import { describe, it, expect } from "vitest";
import fastify from "fastify";
import cookie from "@fastify/cookie";
import { csrfGuard, csrfTokenFor, csrfTokenForSession, customerOriginGuard, isCustomerOriginRejected, isCustomerMutationPath } from "./csrf.js";
import { config } from "../config.js";

describe("B.3 — CSRF", () => {
  it("gera token determinístico por sessão e rejeita outro", () => {
    const a = csrfTokenFor("sessao-a");
    const b = csrfTokenFor("sessao-a");
    const c = csrfTokenFor("sessao-b");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("bloqueia mutação /api/admin sem header x-csrf-token", async () => {
    const app = fastify();
    await app.register(cookie);
    app.addHook("preHandler", csrfGuard);
    app.post("/api/admin/things", async () => ({ ok: true }));
    const token = "fake-session";
    const res = await app.inject({ method: "POST", url: "/api/admin/things", cookies: { aa_session: token } });
    expect(res.statusCode).toBe(403);
    const body = res.json();
    const msg = JSON.stringify(body).toLowerCase();
    expect(msg).toContain("csrf");
    await app.close();
  });

  it("aceita mutação com header correto e ignora GET", async () => {
    const app = fastify();
    await app.register(cookie);
    app.addHook("preHandler", csrfGuard);
    app.post("/api/admin/things", async () => ({ ok: true }));
    app.get("/api/admin/things", async () => ({ ok: true }));
    const session = "fake-session";
    const csrf = csrfTokenFor(session);
    const post = await app.inject({ method: "POST", url: "/api/admin/things", cookies: { aa_session: session }, headers: { "x-csrf-token": csrf } });
    expect(post.statusCode).toBe(200);
    const get = await app.inject({ method: "GET", url: "/api/admin/things", cookies: { aa_session: session } });
    expect(get.statusCode).toBe(200);
    await app.close();
  });

  it("B.1: aceita token CSRF ligado ao id da sessão (request.session)", async () => {
    const app = fastify();
    await app.register(cookie);
    app.addHook("preHandler", async (req) => {
      if (req.url.startsWith("/api/admin")) (req as any).session = { id: "sess-uuid-123" };
    });
    app.addHook("preHandler", csrfGuard);
    app.post("/api/admin/things", async () => ({ ok: true }));
    const csrf = csrfTokenForSession("sess-uuid-123");
    const ok = await app.inject({ method: "POST", url: "/api/admin/things", headers: { "x-csrf-token": csrf } });
    expect(ok.statusCode).toBe(200);
    const bad = await app.inject({ method: "POST", url: "/api/admin/things", headers: { "x-csrf-token": csrfTokenForSession("outra") } });
    expect(bad.statusCode).toBe(403);
    await app.close();
  });
});

// ── CSRF de cliente pela Origin ─────────────────────────────────────────────
const cfgDev = {
  ...config,
  NODE_ENV: "development",
  STORE_URL: "https://loja.exemplo.com.br",
  ADMIN_URL: "https://painel.exemplo.com.br",
} as typeof config;
const cfgProd = {
  ...config,
  NODE_ENV: "production",
  STORE_URL: "https://loja.exemplo.com.br",
  ADMIN_URL: "https://painel.exemplo.com.br",
} as typeof config;

describe("CSRF de cliente — Origin", () => {
  it("escopo: só mutações de conta/carrinho/checkout/reviews/questions", () => {
    expect(isCustomerMutationPath("PUT", "/api/auth/me")).toBe(true);
    expect(isCustomerMutationPath("GET", "/api/auth/me")).toBe(false);
    expect(isCustomerMutationPath("POST", "/api/customer/addresses")).toBe(true);
    expect(isCustomerMutationPath("DELETE", "/api/customer/avatar")).toBe(true);
    expect(isCustomerMutationPath("POST", "/api/cart/items")).toBe(true);
    expect(isCustomerMutationPath("POST", "/api/checkout")).toBe(true);
    expect(isCustomerMutationPath("POST", "/api/store/products/tenis/reviews")).toBe(true);
    expect(isCustomerMutationPath("POST", "/api/store/products/tenis/questions?x=1")).toBe(true);
    expect(isCustomerMutationPath("GET", "/api/store/products/tenis/reviews")).toBe(false);
    expect(isCustomerMutationPath("POST", "/api/auth/login")).toBe(false);
    expect(isCustomerMutationPath("POST", "/api/admin/coupons")).toBe(false);
  });

  it("Origin estranha em mutação da loja: rejeita; loja/admin/localhost dev: aceita", () => {
    expect(isCustomerOriginRejected("POST", "/api/cart/items", "https://evil.example", cfgDev)).toBe(true);
    expect(isCustomerOriginRejected("POST", "/api/cart/items", "https://loja.exemplo.com.br", cfgDev)).toBe(false);
    expect(isCustomerOriginRejected("POST", "/api/cart/items", "https://loja.exemplo.com.br/", cfgDev)).toBe(false);
    expect(isCustomerOriginRejected("PUT", "/api/auth/me", "https://painel.exemplo.com.br", cfgDev)).toBe(false);
    // Dev: browser na :3000 (proxy Next -> :4000) manda esta Origin.
    expect(isCustomerOriginRejected("POST", "/api/cart/items", "http://localhost:3000", cfgDev)).toBe(false);
    expect(isCustomerOriginRejected("POST", "/api/checkout", "http://127.0.0.1:3001", cfgDev)).toBe(false);
  });

  it("sem Origin passa (server-to-server/curl/teste); método seguro passa; fora de escopo passa", () => {
    expect(isCustomerOriginRejected("POST", "/api/cart/items", undefined, cfgDev)).toBe(false);
    expect(isCustomerOriginRejected("POST", "/api/cart/items", "", cfgDev)).toBe(false);
    expect(isCustomerOriginRejected("GET", "/api/cart", "https://evil.example", cfgDev)).toBe(false);
    expect(isCustomerOriginRejected("POST", "/api/auth/login", "https://evil.example", cfgDev)).toBe(false);
  });

  it("em produção, localhost:3000/3001 NÃO é origem permitida", () => {
    expect(isCustomerOriginRejected("POST", "/api/cart/items", "http://localhost:3000", cfgProd)).toBe(true);
    expect(isCustomerOriginRejected("POST", "/api/cart/items", "https://loja.exemplo.com.br", cfgProd)).toBe(false);
  });

  it("hook preHandler: 403 com Origin estranha, 200 com localhost dev e sem Origin", async () => {
    const app = fastify();
    await app.register(cookie);
    app.addHook("preHandler", (req) => customerOriginGuard(req as never, cfgDev));
    app.post("/api/cart/items", async () => ({ ok: true }));
    const evil = await app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: { origin: "https://evil.example" },
      payload: {},
    });
    expect(evil.statusCode).toBe(403);
    const dev = await app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: { origin: "http://localhost:3000" },
      payload: {},
    });
    expect(dev.statusCode).toBe(200);
    const noOrigin = await app.inject({ method: "POST", url: "/api/cart/items", payload: {} });
    expect(noOrigin.statusCode).toBe(200);
    await app.close();
  });
});
