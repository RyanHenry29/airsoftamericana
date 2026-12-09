// language: TS, file: apps/api/src/healthz-fastify.test.ts, target: vitest
/**
 * Contrato do `/healthz` no runtime FASTIFY (local, E2E, dev).
 *
 * O handler cru da Vercel já respondia /healthz (coberto por
 * src/db/healthz-trace.test.ts). O servidor Fastify NÃO tinha a rota — o
 * harness E2E (scripts/windows/e2e-full.cmd) espera /healthz para seguir e
 * ficava em 404 até o timeout.
 *
 * Este teste trava que os DOIS runtimes expõem o mesmo contrato:
 * público, sempre 200, e sem métrica de pool sem o token.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../index.js";

let app: Awaited<ReturnType<typeof createServer>>;

beforeAll(async () => {
  app = await createServer();
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

describe("healthz no runtime Fastify", () => {
  it("responde 200 sem nenhum header", async () => {
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { ok: boolean; timestamp: string; db: { status: string } };
    expect(body.ok).toBe(true);
    expect(body.timestamp).toBeTruthy();
    expect(body.db.status).toBe("trace_not_requested");
  });

  it("sem token, NENHUMA métrica de pool é exposta", async () => {
    const res = await app.inject({ method: "GET", url: "/healthz", headers: { "x-db-trace": "1" } });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { db: { status: string; pmax?: number; inst?: string } };
    expect(body.db.pmax).toBeUndefined();
    expect(body.db.inst).toBeUndefined();
    expect(["trace_disabled", "trace_unauthorized"]).toContain(body.db.status);
  });
});
