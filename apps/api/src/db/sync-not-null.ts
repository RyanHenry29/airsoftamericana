// language: TS, file: apps/api/src/db/sync-not-null.ts, target: PGlite/Postgres
/**
 * Reconcilia a NULLABILITY declarada no schema Drizzle com o banco.
 *
 * Por que existe: o passo 029 (syncSchemaColumns) cria coluna ausente com
 * `ALTER TABLE ... ADD COLUMN IF NOT EXISTS <col> <tipo> [DEFAULT x]`.
 * Coluna NOT NULL **com** default nasce NULLÁVEL: o DEFAULT preenche as
 * linhas, mas a flag NOT NULL não é aplicada. Em produção,
 * `order_status_history.actor_type` (NOT NULL DEFAULT 'system') ficou
 * nullable — o schema dizia NOT NULL, o banco dizia NULL.
 *
 * Este passo fecha a lacuna depois do 029: para cada coluna que o schema
 * declara NOT NULL e o banco tem nullable, preenche os nulos (default do
 * banco ou valor neutro por tipo) e aplica SET NOT NULL.
 *
 * SEGURANÇA DE INTEGRIDADE: coluna com CHAVE ESTRANGEIRA nunca recebe valor
 * fabricado. Um `gen_random_uuid()` em coluna FK viola a integridade
 * referencial (ou, pior, aponta o registro para um pai inventado). Nesses
 * casos:
 *   - sem linhas nulas  → aplica SET NOT NULL (não há o que preencher);
 *   - com linhas nulas  → NÃO backfilleia: reporta a coluna para decisão
 *     humana e segue com as demais. Zero escrita, zero registro órfão.
 *
 * Idempotente: rodar de novo não altera nada. Não mexe em tabelas/colunas
 * que o schema não conhece — o ledger de migrações é quem decide o que existe.
 */
import { is, sql } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";
import type { Db } from "./index.js";
import * as schema from "./schema.js";

export type NotNullFix = {
  table: string;
  column: string;
  action: "preenchida" | "sem_default" | "fk_sem_pai" | "sem_linhas";
};

type DbColumn = {
  table_name: string;
  column_name: string;
  is_nullable: string;
  column_default: string | null;
  data_type: string;
  udt_name: string;
};

type FkRef = { column: string; ref_table: string; ref_column: string };

/** Valor neutro por tipo, para coluna NOT NULL sem default no banco. */
function neutralValue(dataType: string, udtName: string, enumLabels: Map<string, string[]>): string | null {
  if (dataType === "uuid") return "gen_random_uuid()";
  if (dataType === "boolean") return "false";
  if (dataType === "integer" || dataType === "bigint" || dataType === "smallint") return "0";
  if (dataType === "numeric" || dataType === "real" || dataType === "double precision") return "0";
  if (dataType === "jsonb" || dataType === "json") return "'{}'::jsonb";
  if (dataType === "text" || dataType === "character varying" || dataType === "character") return "''";
  if (dataType === "timestamp with time zone" || dataType === "timestamp without time zone") return "now()";
  if (dataType === "date") return "current_date";
  if (dataType === "USER-DEFINED") {
    // ENUM: usa o primeiro rótulo do tipo — qualquer valor fora dele é rejeitado.
    const labels = enumLabels.get(udtName);
    return labels && labels.length ? `'${labels[0]!.replace(/'/g, "''")}'::"${udtName}"` : null;
  }
  return null;
}

/** Colunas declaradas NOT NULL no schema Drizzle. */
function declaredNotNull(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const value of Object.values(schema)) {
    if (!is(value, PgTable)) continue;
    const config = getTableConfig(value);
    const cols = config.columns.filter((c) => c.notNull === true).map((c) => c.name);
    if (cols.length) out.set(config.name, cols);
  }
  return out;
}

/** PGlite devolve o array de linhas direto; node-postgres devolve { rows }. */
function rowsOf(result: unknown): unknown[] {
  if (Array.isArray(result)) return result;
  const rows = (result as { rows?: unknown[] } | null)?.rows;
  return Array.isArray(rows) ? rows : [];
}

/**
 * Aplica SET NOT NULL onde o schema exige e o banco não garante.
 * Retorna o que foi corrigido (vazio = nada a fazer).
 */
export async function syncNotNull(db: Db): Promise<NotNullFix[]> {
  const rows = rowsOf(
    await db.execute(sql`
    SELECT table_name, column_name, is_nullable, column_default, data_type, udt_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
  `),
  ) as DbColumn[];

  const enumRows = rowsOf(
    await db.execute(sql`
    SELECT t.typname AS type_name, e.enumlabel AS label
    FROM pg_type t
    JOIN pg_enum e ON e.enumtypid = t.oid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public'
    ORDER BY t.typname, e.enumsortorder
  `),
  ) as Array<{ type_name: string; label: string }>;

  const enumLabels = new Map<string, string[]>();
  for (const e of enumRows) {
    const list = enumLabels.get(e.type_name) ?? [];
    list.push(e.label);
    enumLabels.set(e.type_name, list);
  }

  // Chaves estrangeiras por coluna: `table.column` -> tabela referenciada.
  const fkRows = rowsOf(
    await db.execute(sql`
    SELECT kcu.table_name, kcu.column_name,
           ccu.table_name AS ref_table, ccu.column_name AS ref_column
    FROM information_schema.key_column_usage kcu
    JOIN information_schema.constraint_column_usage ccu
      ON ccu.constraint_name = kcu.constraint_name
     AND ccu.constraint_schema = kcu.constraint_schema
    JOIN information_schema.table_constraints tc
      ON tc.constraint_name = kcu.constraint_name
     AND tc.constraint_schema = kcu.constraint_schema
     AND tc.constraint_type = 'FOREIGN KEY'
    WHERE kcu.table_schema = 'public'
  `),
  ) as Array<{ table_name: string; column_name: string; ref_table: string; ref_column: string }>;

  const fks = new Map<string, FkRef>();
  for (const f of fkRows) {
    fks.set(`${f.table_name}.${f.column_name}`, {
      column: f.column_name,
      ref_table: f.ref_table,
      ref_column: f.ref_column,
    });
  }

  const expected = declaredNotNull();
  const real = new Map<string, DbColumn>();
  for (const c of rows) real.set(`${c.table_name}.${c.column_name}`, c);

  const fixed: NotNullFix[] = [];
  for (const [table, columns] of expected) {
    for (const column of columns) {
      const dbCol = real.get(`${table}.${column}`);
      if (!dbCol) continue; // coluna ainda não existe — quem cria é o 029
      if (dbCol.is_nullable !== "YES") continue; // já é NOT NULL

      // Quantas linhas ficariam sem valor? Decide se há backfill a fazer.
      const nulosRows = rowsOf(
        await db.execute(
          sql.raw(`SELECT count(*)::int AS nulos FROM "${table}" WHERE "${column}" IS NULL`),
        ),
      ) as Array<{ nulos: number }>;
      const nulos = nulosRows[0]?.nulos ?? 0;

      const fk = fks.get(`${table}.${column}`);
      if (nulos > 0) {
        // 1) default do banco — expressão pronta, respeita a intenção do schema.
        if (dbCol.column_default) {
          await db.execute(
            sql.raw(
              `UPDATE "${table}" SET "${column}" = ${dbCol.column_default} WHERE "${column}" IS NULL`,
            ),
          );
          fixed.push({ table, column, action: "preenchida" });
        } else if (fk) {
          // 2) coluna FK sem default: NÃO fabricar valor. Um uuid aleatório
          // violaria a integridade referencial; reatribuir a um pai real
          // mudaria o significado do registro. Decisão humana necessária.
          fixed.push({ table, column, action: "fk_sem_pai" });
          continue; // NÃO aplica SET NOT NULL nesta coluna
        } else {
          // 3) valor neutro por tipo.
          const neutral = neutralValue(dbCol.data_type, dbCol.udt_name, enumLabels);
          if (neutral) {
            await db.execute(
              sql.raw(
                `UPDATE "${table}" SET "${column}" = ${neutral} WHERE "${column}" IS NULL`,
              ),
            );
            fixed.push({ table, column, action: "preenchida" });
          } else {
            fixed.push({ table, column, action: "sem_default" });
            continue; // tipo sem valor neutro: não força a constraint
          }
        }
      } else {
        fixed.push({ table, column, action: "sem_linhas" });
      }

      // Aplica a restrição.
      await db.execute(
        sql.raw(`ALTER TABLE "${table}" ALTER COLUMN "${column}" SET NOT NULL`),
      );
    }
  }

  return fixed;
}
