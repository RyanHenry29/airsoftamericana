// language: TS, file: apps/api/src/db/sync-not-null.test.ts, target: vitest
/**
 * Regressão PEND-04 — nullability declarada no schema × nullability no banco.
 *
 * Defeito de origem: o passo 029 (syncSchemaColumns) cria coluna ausente com
 * `ADD COLUMN IF NOT EXISTS <col> <tipo> [DEFAULT x]`. Coluna NOT NULL **com**
 * default nasce NULLÁVEL — o default preenche as linhas, mas a flag NOT NULL
 * não é aplicada. Em produção, `order_status_history.actor_type`
 * (NOT NULL DEFAULT 'system') ficou nullable.
 *
 * O passo 032 (sync-not-null.ts) fecha a lacuna depois do 029.
 *
 * Este teste trava:
 * (1) invariante global — depois de migrate(), toda coluna NOT NULL do schema
 *     Drizzle é NOT NULL no banco;
 * (2) o ciclo real: 029 recria a coluna nullable → 032 corrige → a restrição
 *     passa a valer de fato (23502 ao escrever NULL).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "drizzle-orm";
import { is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";
import { getDb, closeDb } from "./index.js";
import type { Db } from "./index.js";
import { migrate } from "./migrate.js";
import { syncSchemaColumns } from "./sync-columns.js";
import { syncNotNull } from "./sync-not-null.js";
import * as schema from "./schema.js";

let db: Db;

type ColumnInfo = { is_nullable: string; column_default: string | null };

/** PGlite devolve o array de linhas direto; node-postgres devolve { rows }. */
function rowsOf(result: unknown): unknown[] {
  if (Array.isArray(result)) return result;
  const rows = (result as { rows?: unknown[] } | null)?.rows;
  return Array.isArray(rows) ? rows : [];
}

async function columnInfo(table: string, column: string): Promise<ColumnInfo | null> {
  const rows = rowsOf(
    await db.execute(sql`
    SELECT is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ${table} AND column_name = ${column}
  `),
  ) as ColumnInfo[];
  return rows[0] ?? null;
}

/** Colunas NOT NULL declaradas no schema Drizzle. */
function declaredNotNull(): Array<{ table: string; column: string }> {
  const out: Array<{ table: string; column: string }> = [];
  for (const value of Object.values(schema)) {
    if (!is(value, PgTable)) continue;
    const config = getTableConfig(value);
    for (const c of config.columns) {
      if (c.notNull === true) out.push({ table: config.name, column: c.name });
    }
  }
  return out;
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

afterAll(async () => {
  await closeDb();
});

describe("nullability — schema Drizzle × banco", () => {
  it("toda coluna NOT NULL do schema é NOT NULL no banco depois de migrate()", async () => {
    const expected = declaredNotNull();
    const rows = rowsOf(
      await db.execute(sql`
        SELECT table_name, column_name, is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public'
      `),
    ) as Array<{ table_name: string; column_name: string; is_nullable: string }>;
    const real = new Map(rows.map((r) => [`${r.table_name}.${r.column_name}`, r.is_nullable]));

    const divergentes: string[] = [];
    for (const { table, column } of expected) {
      const isNullable = real.get(`${table}.${column}`);
      if (isNullable === "YES") divergentes.push(`${table}.${column}`);
    }
    expect(divergentes, `colunas NOT NULL no schema mas nullable no banco: ${divergentes.join(", ")}`).toHaveLength(0);
  });

  it("029 recria a coluna com default como nullable — 032 corrige e a restrição passa a valer", async () => {
    // payment_events.attempts é NOT NULL DEFAULT 0 no schema Drizzle.
    await db.execute(sql`ALTER TABLE "payment_events" DROP COLUMN "attempts"`);
    expect(await columnInfo("payment_events", "attempts")).toBeNull();

    // 029 (syncSchemaColumns) — recria com default, mas SEM a flag NOT NULL.
    await syncSchemaColumns(db);
    const recriada = await columnInfo("payment_events", "attempts");
    expect(recriada).not.toBeNull();
    expect(recriada!.column_default).toContain("0");
    expect(recriada!.is_nullable, "029 cria nullable — por isso existe o passo 032").toBe("YES");

    // 032 (syncNotNull) — corrige.
    const fixed = await syncNotNull(db);
    expect(fixed.some((f) => f.table === "payment_events" && f.column === "attempts")).toBe(true);

    const corrigida = await columnInfo("payment_events", "attempts");
    expect(corrigida!.is_nullable).toBe("NO");
    expect(corrigida!.column_default).toContain("0");
  });

  it("o NOT NULL é aplicado de fato (23502 ao escrever NULL) e o default preenche linhas existentes", async () => {
    const id = crypto.randomUUID();
    await db.execute(sql`
      INSERT INTO "payment_events" ("id", "provider", "event_id", "type", "payload")
      VALUES (${id}, 'teste-sync', ${`evt-${id}`}, 'teste', '{}'::jsonb)
    `);
    const [row] = rowsOf(
      await db.execute(sql`SELECT "attempts" FROM "payment_events" WHERE "id" = ${id}`),
    ) as Array<{ attempts: number }>;
    expect(row!.attempts).toBe(0);

    let caught: unknown;
    try {
      await db.execute(sql`UPDATE "payment_events" SET "attempts" = NULL WHERE "id" = ${id}`);
    } catch (err) {
      caught = err;
    }
    expect(caught, "UPDATE em coluna NOT NULL deve falhar").toBeDefined();
    const cadeia: string[] = [];
    for (let e = caught as { code?: string; message?: string; cause?: unknown } | undefined; e; e = e.cause as never) {
      cadeia.push(`${e.code ?? ""} ${e.message ?? ""}`);
    }
    expect(cadeia.join(" | ")).toMatch(/23502|not-null/i);

    await db.execute(sql`DELETE FROM "payment_events" WHERE "id" = ${id}`);
  });

  it("rodar o 032 de novo é idempotente (nada a corrigir)", async () => {
    const fixed = await syncNotNull(db);
    expect(fixed).toHaveLength(0);
  });

  it("coluna FK com linhas nulas NÃO recebe valor fabricado (integridade referencial)", async () => {
    // products.category_id é NOT NULL FK -> categories(id) no schema Drizzle.
    // Simula o banco legado: coluna nullable com uma linha órfã.
    await db.execute(sql`ALTER TABLE "products" ALTER COLUMN "category_id" DROP NOT NULL`);
    const id = crypto.randomUUID();
    await db.execute(sql`
      INSERT INTO "products" ("id", "name", "slug", "category_id")
      VALUES (${id}, 'Produto FK', ${`prod-fk-${id}`}, NULL)
    `);

    const fixed = await syncNotNull(db);
    const entrada = fixed.find((f) => f.table === "products" && f.column === "category_id");
    expect(entrada, "a coluna FK deve ser reportada").toBeDefined();
    expect(entrada!.action).toBe("fk_sem_pai");

    // A coluna continua nullable (não foi forçada) e o valor NÃO foi
    // fabricado: um uuid aleatório violaria a FK para categories.
    const info = await columnInfo("products", "category_id");
    expect(info!.is_nullable).toBe("YES");
    const rows = rowsOf(
      await db.execute(sql`SELECT "category_id" FROM "products" WHERE "id" = ${id}`),
    ) as Array<{ category_id: string | null }>;
    expect(rows[0]!.category_id).toBeNull();

    await db.execute(sql`DELETE FROM "products" WHERE "id" = ${id}`);
    await db.execute(sql`ALTER TABLE "products" ALTER COLUMN "category_id" SET NOT NULL`);
  });
});
