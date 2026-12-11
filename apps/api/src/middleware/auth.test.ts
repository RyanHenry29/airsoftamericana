// language: TS, file: apps/api/src/middleware/auth.test.ts, target: vitest
// Revogação de JWT do cliente após reset de senha (migration 045):
// regra pura iat × password_changed_at + roundtrip do iat no sign/verify.
import { describe, it, expect } from "vitest";
import { SignJWT } from "jose";
import { config } from "../config.js";
import { isIssuedBeforePasswordChange, signJwt, verifyJwt } from "./auth.js";

describe("isIssuedBeforePasswordChange", () => {
  it("sem troca registrada (null/undefined): nada é revogado — tokens antigos válidos", () => {
    expect(isIssuedBeforePasswordChange(100, null)).toBe(false);
    expect(isIssuedBeforePasswordChange(100, undefined)).toBe(false);
    expect(isIssuedBeforePasswordChange(undefined, null)).toBe(false);
  });

  it("iat anterior ao segundo da troca: revogado", () => {
    expect(isIssuedBeforePasswordChange(99, new Date(100_900))).toBe(true);
    expect(isIssuedBeforePasswordChange(0, new Date(100_900))).toBe(true);
  });

  it("iat no mesmo segundo da troca: válido (iat não tem fração; login logo após o reset não pode cair)", () => {
    expect(isIssuedBeforePasswordChange(100, new Date(100_000))).toBe(false);
    expect(isIssuedBeforePasswordChange(100, new Date(100_900))).toBe(false);
  });

  it("iat posterior à troca: válido", () => {
    expect(isIssuedBeforePasswordChange(101, new Date(100_900))).toBe(false);
  });

  it("aceita string ISO e falha fechada sem iat quando há troca registrada", () => {
    expect(isIssuedBeforePasswordChange(99, new Date(100_000).toISOString())).toBe(true);
    expect(isIssuedBeforePasswordChange(undefined, new Date(100_000))).toBe(true);
  });
});

describe("verifyJwt — pin de algoritmo HS256", () => {
  const secret = new TextEncoder().encode(config.JWT_SECRET);
  const claims = { sub: "cust-1", role: "customer", type: "customer" };

  it("token HS256 válido (emitido por signJwt) passa", async () => {
    const token = await signJwt({ sub: "cust-1", role: "customer", type: "customer" });
    await expect(verifyJwt(token)).resolves.toMatchObject(claims);
  });

  it("token alg HS384 assinado com o mesmo segredo é rejeitado", async () => {
    const token = await new SignJWT(claims)
      .setProtectedHeader({ alg: "HS384" })
      .setIssuedAt()
      .setExpirationTime("24h")
      .sign(secret);
    await expect(verifyJwt(token)).rejects.toThrow();
  });

  it("token alg none (sem assinatura) é rejeitado", async () => {
    const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const token = `${enc({ alg: "none", typ: "JWT" })}.${enc({ ...claims, iat: now, exp: now + 3600 })}.`;
    await expect(verifyJwt(token)).rejects.toThrow();
  });
});

describe("signJwt/verifyJwt — iat", () => {
  it("roundtrip preserva iat numérico em segundos", async () => {
    const before = Math.floor(Date.now() / 1000);
    const token = await signJwt({ sub: "cust-1", role: "customer", type: "customer" });
    const payload = await verifyJwt(token);
    expect(payload.type).toBe("customer");
    expect(payload.sub).toBe("cust-1");
    expect(payload.iat).toBeGreaterThanOrEqual(before);
    expect(payload.iat).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 1);
  });
});
