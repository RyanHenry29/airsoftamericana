// language: TS, file: apps/api/src/metrics/healthz-detailed.test.ts, target: vitest + PGlite
// OBS-04: fila de eventos de pagamento travada (pendente > 15 min) ou
// dead-letter recente derruba o check paymentQueue para degraded — sem 503.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fastify from "fastify";
import { eq } from "drizzle-orm";
import { getDb, schema, type Db } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { registerHealthDetailed } from "./healthz-detailed.js";

let db: Db;
let app: ReturnType<typeof fastify>;
const RUN = Date.now();
const insertedIds: string[] = [];

function parseDetail(detail: string | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of (detail ?? "").split(" ")) {
    const [k, v] = part.split(":");
    if (k && v != null && !Number.isNaN(Number(v))) out[k] = Number(v);
  }
  return out;
}

async function detailed() {
  const res = await app.inject({ method: "GET", url: "/health/detailed" });
  return { status: res.statusCode, body: res.json() as any };
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
  app = fastify();
  await registerHealthDetailed(app, db);
  await app.ready();
});

afterAll(async () => {
  for (const id of insertedIds) {
    await db.delete(schema.paymentEvents).where(eq(schema.paymentEvents.id, id)).catch(() => undefined);
  }
  await app.close();
});

describe("GET /health/detailed — paymentQueue (OBS-04)", () => {
  it("expõe o check paymentQueue com contagens no detail", async () => {
    const { status, body } = await detailed();
    expect(status).toBe(200);
    expect(body.checks.paymentQueue).toBeTruthy();
    const counts = parseDetail(body.checks.paymentQueue.detail);
    expect(counts.pending).toBeTypeOf("number");
    expect(counts.stuck15m).toBeTypeOf("number");
    expect(counts.dead24h).toBeTypeOf("number");
  });

  it("evento pendente há >15 min sobe stuck15m e degrada o overall (200)", async () => {
    const before = parseDetail((await detailed()).body.checks.paymentQueue.detail);
    const [row] = await db
      .insert(schema.paymentEvents)
      .values({
        provider: "test-health",
        eventId: `health-stuck-${RUN}`,
        type: "payment.approved",
        payload: {},
        createdAt: new Date(Date.now() - 60 * 60 * 1000),
      })
      .returning();
    insertedIds.push(row!.id);

    const { status, body } = await detailed();
    expect(status).toBe(200);
    expect(body.status).toBe("degraded");
    expect(body.checks.paymentQueue.status).toBe("unhealthy");
    const after = parseDetail(body.checks.paymentQueue.detail);
    expect(after.stuck15m).toBe((before.stuck15m ?? 0) + 1);
    expect(after.pending).toBe((before.pending ?? 0) + 1);
  });

  it("dead-letter nas últimas 24h também degrada", async () => {
    const before = parseDetail((await detailed()).body.checks.paymentQueue.detail);
    const [row] = await db
      .insert(schema.paymentEvents)
      .values({
        provider: "test-health",
        eventId: `health-dead-${RUN}`,
        type: "payment.approved",
        payload: {},
        deadLetter: true,
      })
      .returning();
    insertedIds.push(row!.id);

    const { body } = await detailed();
    const after = parseDetail(body.checks.paymentQueue.detail);
    expect(after.dead24h).toBe((before.dead24h ?? 0) + 1);
    expect(body.checks.paymentQueue.status).toBe("unhealthy");
  });
});
