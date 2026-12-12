// language: TS, file: apps/api/src/delegated-path.test.ts, target: vitest
// O handler serverless (Vercel) só alcança os caminhos delegados ao Fastify
// ou implementados à mão em route(). As rotas abaixo só existem no Fastify;
// sem delegar, respondiam 404/401 apenas em produção.
import { describe, expect, it } from "vitest";
import { isDelegatedPath } from "../index.js";

describe("isDelegatedPath (paridade dev × produção)", () => {
  it("delega foto de avaliação, troca de senha e avatar do cliente", () => {
    expect(isDelegatedPath("/api/store/reviews/00000000-0000-4000-8000-000000000000/photo", "GET")).toBe(true);
    expect(isDelegatedPath("/api/auth/change-password", "POST")).toBe(true);
    expect(isDelegatedPath("/api/customer/avatar", "GET")).toBe(true);
    expect(isDelegatedPath("/api/customer/avatar", "POST")).toBe(true);
    expect(isDelegatedPath("/api/customer/avatar", "DELETE")).toBe(true);
    expect(isDelegatedPath("/api/customer/addresses", "GET")).toBe(true);
  });

  it("delega checkout (visitante) e detalhe do pedido (com payment)", () => {
    expect(isDelegatedPath("/api/checkout", "POST")).toBe(true);
    expect(isDelegatedPath("/api/orders/AA-261212-000001", "GET")).toBe(true);
  });

  it("mantém no handler cru o que ele implementa", () => {
    expect(isDelegatedPath("/api/auth/me", "GET")).toBe(false);
    expect(isDelegatedPath("/api/cart", "GET")).toBe(false);
    expect(isDelegatedPath("/api/orders", "GET")).toBe(false);
    expect(isDelegatedPath("/api/store/home", "GET")).toBe(false);
  });
});
