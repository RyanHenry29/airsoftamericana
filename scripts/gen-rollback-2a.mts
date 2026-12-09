// file: scripts/gen-rollback-2a.mts, target: tsx (Node)
// purpose: GERA e TESTA o rollback operacional da 2a passagem.
//
//          1) restaura o dump do backup em 2 bancos locais (restore_test, rollback_test)
//          2) simula o apply (mesmo write-set do confirmAndApply) no rollback_test
//          3) gera docs/migration/rollback-2a-passagem.sql a partir do snapshot
//          4) roda o rollback gerado no rollback_test e compara md5 com o snapshot
//             -> prova que o rollback devolve o catalogo ao estado byte-identico
//          5) roda o rollback num terceiro banco com o catalogo alterado
//             -> a guarda tem de ABORTAR sem tocar nada
//
//          Nada disso toca producao: e tudo em cluster PG17 local.
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const imp = (p: string) => import(pathToFileURL(p).href);
const require = createRequire(join(REPO, "apps/api/package.json"));
const { Client } = require("pg");
const { drizzle } = require("drizzle-orm/node-postgres");

const AAENV = process.env.AAENV ?? "C:/Users/Henryxin7/AppData/Local/Temp/opencode/aaenv";

/** backup_id mais recente em AAENV/backups (ordem lexicografica = timestamp). */
function latestBackupId(): string {
  const dir = join(AAENV, "backups");
  const ids = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith("apply2a-"))
    .map((d) => d.name)
    .sort();
  if (!ids.length) throw new Error(`nenhum backup em ${dir}`);
  return ids[ids.length - 1];
}

const DOCS = join(REPO, "docs/migration");
const ARQ = "catalogo-import-2a-passagem.csv";
const PGBIN = `${AAENV}/pg17/pgsql/bin`;
const PORT = 54329;
// O backup vem do manifesto mais recente salvo em AAENV/backups (ou de BACKUP_ID).
const BACKUP_ID = process.env.BACKUP_ID ?? latestBackupId();
const BACKUP_DIR = join(AAENV, "backups", BACKUP_ID);
const DUMP = join(BACKUP_DIR, "catalogo-4tablas.dump");
const MANIFESTO = join(BACKUP_DIR, "manifesto-backup.json");
const SCRATCH = join(BACKUP_DIR, "rollback-test");
const TABELAS = ["products", "product_variants", "inventory", "product_images"];

const pg = (bin: string, args: string[], opts: any = {}) => {
  const r = spawnSync(join(PGBIN, bin), args, { encoding: "utf8", windowsHide: true, ...opts });
  if (r.status !== 0) throw new Error(`${bin} falhou (${r.status}): ${(r.stderr || r.stdout || "").slice(0, 1200)}`);
  return r.stdout;
};
const esperaPorta = (porta: number, ms: number) =>
  new Promise<void>((resolve, reject) => {
    const fim = Date.now() + ms;
    const tentar = () => {
      const s = require("node:net").connect(porta, "127.0.0.1");
      s.once("connect", () => { s.destroy(); resolve(); });
      s.once("error", () => {
        s.destroy();
        if (Date.now() > fim) reject(new Error(`porta ${porta} nao abriu`));
        else setTimeout(tentar, 400);
      });
    };
    tentar();
  });
const esperaPortaFechada = async (porta: number, ms: number) => {
  const fim = Date.now() + ms;
  for (;;) {
    const ok = await new Promise<boolean>((resolve) => {
      const s = require("node:net").connect(porta, "127.0.0.1");
      s.once("connect", () => { s.destroy(); resolve(true); });
      s.once("error", () => { s.destroy(); resolve(false); });
    });
    if (!ok) return true;
    if (Date.now() > fim) return false;
    await new Promise((r) => setTimeout(r, 400));
  }
};

// ------------------------------------------------------------------ SQL utils
const lit = (v: any): string => {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") return String(v);
  if (v instanceof Date) return `'${v.toISOString()}'::timestamptz`;
  const s = String(v);
  if (s.includes("\\")) return `E'${s.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
  return `'${s.replace(/'/g, "''")}'`;
};
const vals = (rows: any[], cols: string[]) =>
  rows.map((r) => `(${cols.map((c) => lit(r[c])).join(", ")})`).join(",\n  ");

// ------------------------------------------------------------------ 0. manifesto
if (!existsSync(MANIFESTO)) throw new Error(`manifesto ausente: ${MANIFESTO}`);
const manifesto = JSON.parse(readFileSync(MANIFESTO, "utf8"));
console.log(`=== 0. backup de origem ===`);
console.log(`  backup_id: ${manifesto.backup_id}`);
console.log(`  dump sha256: ${manifesto.dump.sha256}`);
console.log(`  snapshot_em: ${manifesto.snapshot_em}`);
console.log(`  restore_test: ${manifesto.restore_test?.veredito}`);

// ------------------------------------------------------------------ 1. cluster
if (existsSync(join(SCRATCH, "data", "postmaster.pid"))) {
  spawnSync(join(PGBIN, "pg_ctl.exe"), ["-D", join(SCRATCH, "data"), "-m", "fast", "-w", "-t", "60", "stop"], { encoding: "utf8", windowsHide: true, stdio: "ignore" });
  await esperaPortaFechada(PORT, 30_000);
}
rmSync(SCRATCH, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
mkdirSync(SCRATCH, { recursive: true });
pg("initdb.exe", ["-D", join(SCRATCH, "data"), "-U", "postgres", "-A", "trust", "--encoding=UTF8", "--locale=C"], { stdio: "pipe" });
pg("pg_ctl.exe", ["-D", join(SCRATCH, "data"), "-l", join(SCRATCH, "server.log"), "-o", `-p ${PORT} -h 127.0.0.1 -c listen_addresses=127.0.0.1`, "-w", "-t", "60", "start"], { stdio: "ignore" });
await esperaPorta(PORT, 60_000);
console.log("=== 1. cluster local no ar ===");

for (const dbName of ["restore_test", "rollback_test", "guard_test"]) {
  pg("dropdb.exe", ["-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "--if-exists", dbName], { stdio: "pipe" });
  pg("createdb.exe", ["-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", dbName], { stdio: "pipe" });
  pg("pg_restore.exe", ["-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "-d", dbName, "--no-owner", "--no-privileges", "--exit-on-error", DUMP], { stdio: "pipe" });
  console.log(`  ${dbName}: dump restaurado`);
}

const conn = (db: string) => new Client({ connectionString: `postgres://postgres@127.0.0.1:${PORT}/${db}` });
const md5De = async (c: any, t: string) => {
  await c.query(`set DateStyle = 'ISO, MDY'; set TimeZone = 'UTC'; set extra_float_digits = 3;`);
  const res = await c.query(`select md5(coalesce(string_agg(x.linha, '' order by x.ord),'')) h from (select t.id::text ord, t::text linha from ${t} t) x`);
  const r = Array.isArray(res) ? res[res.length - 1] : res;
  return r.rows[0].h;
};

const snap = await conn("restore_test");
await snap.connect();
// timestamps como texto com precisao de microssegundos (o Date do driver perderia micros)
const TS = (col: string) => `to_char(${col} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const snapProducts = (await snap.query(`select id, name, slug, short_description, description, category_id, brand_id, age_restricted, featured, published, condicao, estado_conservacao, itens_inclusos, garantia_dias, tags,
   ${TS("updated_at")} updated_at, ${TS("published_at")} published_at from products order by id`)).rows;
const snapVariants = (await snap.query(`select id, product_id, sku, name, price_cents, promo_price_cents from product_variants order by id`)).rows;
const snapInventory = (await snap.query(`select id, variant_id, physical, reserved, min_quantity, ${TS("updated_at")} updated_at from inventory order by id`)).rows;
const snapImages = (await snap.query(`select id, product_id, url, alt, kind, position from product_images order by id`)).rows;
const snapMd5: any = {};
for (const t of TABELAS) snapMd5[t] = await md5De(snap, t);
console.log(`  snapshot: produtos=${snapProducts.length} variantes=${snapVariants.length} inventory=${snapInventory.length} imagens=${snapImages.length}`);

// ------------------------------------------------------- 2. preview (importador real)
const schema = await imp(join(REPO, "apps/api/src/db/schema.ts"));
const { validateAndPreview } = await imp(join(REPO, "apps/api/src/services/catalog-import.ts"));
const file = readFileSync(join(DOCS, ARQ), "utf8");
const localPool = new (require("pg").Pool)({ connectionString: `postgres://postgres@127.0.0.1:${PORT}/restore_test`, max: 2 });
const db = drizzle(localPool, { schema });
const preview = await validateAndPreview(db, { file, filename: ARQ, mime: "text/csv", sizeBytes: Buffer.byteLength(file, "utf8") });
console.log(`  preview no snapshot: valid=${preview.valid} invalid=${preview.invalid} wouldCreate=${preview.wouldCreate} wouldUpdate=${preview.wouldUpdate}`);
if (preview.valid !== 310 || preview.invalid !== 0) throw new Error("preview inesperado no cluster local");

// ------------------------------------------- 3. simula o apply (write-set real)
const rb = await conn("rollback_test");
await rb.connect();
const cats = new Map((await rb.query(`select id, slug from categories`)).rows.map((r: any) => [r.slug, r.id]));
const brs = new Map((await rb.query(`select id, slug from brands`)).rows.map((r: any) => [r.slug, r.id]));
const prodIdBySlug = new Map((await rb.query(`select id, slug from products`)).rows.map((r: any) => [r.slug, r.id]));
const varBySku = new Map((await rb.query(`select id, sku from product_variants`)).rows.map((r: any) => [r.sku, r.id]));
let simSku = 0, simSlug = 0, simImgs = 0, simInv = 0;

await rb.query("begin");
for (const r of preview.rows as any[]) {
  const pid = prodIdBySlug.get(r.slug)!;
  const catId = cats.get(r.categorySlug)!;
  const brandId = r.brandSlug ? brs.get(r.brandSlug) ?? null : null;
  await rb.query(
    `update products set name=$2, slug=$3, short_description=$4, description=$5, category_id=$6, brand_id=$7,
       age_restricted=$8, featured=$9, published=$10, condicao=$11, estado_conservacao=$12, itens_inclusos=$13,
       tags=$14, updated_at=now(), published_at=$15
     where id=$1`,
    [pid, r.name, r.slug, r.shortDescription ?? "", r.description ?? "", catId, brandId, r.ageRestricted, r.featured, r.published,
     r.condicao, r.estadoConservacao ?? "", r.itensInclusos ?? "", r.tags ?? "", r.published ? new Date() : null],
  );
  // imagens: delete + insert (novos ids, alt=nome, kind='image', position 0..n-1)
  await rb.query(`delete from product_images where product_id=$1`, [pid]);
  if (r.images.length) {
    for (let i = 0; i < r.images.length; i++) {
      await rb.query(`insert into product_images (id, product_id, url, alt, kind, position) values (gen_random_uuid(), $1, $2, $3, 'image', $4)`,
        [pid, r.images[i], r.name.slice(0, 200), i]);
    }
    simImgs += r.images.length;
  }
  const vid = varBySku.get(r.sku);
  if (vid) {
    simSku++;
    await rb.query(`update product_variants set name=$2, price_cents=$3, promo_price_cents=$4 where id=$1`,
      [vid, r.name, r.priceCents, r.promoPriceCents ?? null]);
    await rb.query(`update inventory set physical=$2, updated_at=now() where variant_id=$1`, [vid, r.stock]);
    simInv++;
  } else {
    simSlug++;
  }
}
await rb.query("commit");
const posMd5: any = {};
for (const t of TABELAS) posMd5[t] = await md5De(rb, t);
console.log(`  apply simulado: caminho sku=${simSku} slug=${simSlug} imagens=${simImgs} inventory=${simInv}`);
console.log(`  md5 pos-apply : products=${posMd5.products.slice(0, 12)} images=${posMd5.product_images.slice(0, 12)}`);

// --------------------------------------------------- 4. gera o rollback SQL
const colsProd = ["id", "name", "slug", "short_description", "description", "category_id", "brand_id", "age_restricted", "featured", "published", "condicao", "estado_conservacao", "itens_inclusos", "garantia_dias", "tags", "updated_at", "published_at"];
const colsVar = ["id", "product_id", "sku", "name", "price_cents", "promo_price_cents"];
const colsInv = ["id", "variant_id", "physical", "min_quantity", "updated_at"];
const colsImg = ["id", "product_id", "url", "alt", "kind", "position"];

const sql = `-- =============================================================================
-- ROLLBACK DA 2a PASSAGEM DO CATALOGO (310 produtos)
-- Gerado em ${new Date().toISOString()} a partir do backup validado
--   backup_id : ${BACKUP_ID}
--   dump      : catalogo-4tablas.dump (pg_dump -Fc --serializable-deferrable)
--   sha256    : ${manifesto.dump.sha256}
--   snapshot  : ${manifesto.snapshot_em} (producao, Supabase psswdwsvybsqrflhpuqx)
--
-- O QUE ESTE ARQUIVO FAZ
--   Devolve products / product_variants / inventory / product_images ao estado
--   EXATO do snapshot, dentro de UMA transacao. Nao toca brands, categories,
--   pedidos, pagamentos nem qualquer outra tabela.
--
-- COMO USAR (producao)
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f rollback-2a-passagem.sql
--   (a transacao aborta sozinha se a guarda nao bater)
--
-- GUARDA
--   O script so roda se o catalogo estiver no mesmo formato do snapshot
--   (310 produtos, 566 variantes, 566 registros de inventario, 631 imagens com os
--   mesmos pares produto/URL). Se algo mudou, ele ABORTA sem escrever nada.
--
-- NOTA SOBRE inventory.reserved
--   reserved NAO e restaurado: o apply nunca escreve esse campo e uma reserva
--   viva (venda posterior ao apply) nao pode ser cancelada por um rollback.
-- =============================================================================

begin;

set local lock_timeout = '10s';
set local statement_timeout = '300s';

create temp table rb_products (
  id uuid primary key, name varchar not null, slug varchar not null,
  short_description text, description text, category_id uuid not null, brand_id uuid,
  age_restricted boolean not null, featured boolean not null, published boolean not null,
  condicao varchar not null, estado_conservacao varchar, itens_inclusos text,
  garantia_dias integer not null, tags text, updated_at timestamptz, published_at timestamptz
) on commit drop;
insert into rb_products values
  ${vals(snapProducts, colsProd)};

create temp table rb_variants (
  id uuid primary key, product_id uuid not null, sku varchar not null, name varchar not null,
  price_cents integer not null, promo_price_cents integer
) on commit drop;
insert into rb_variants values
  ${vals(snapVariants, colsVar)};

create temp table rb_inventory (
  id uuid primary key, variant_id uuid not null, physical integer not null,
  min_quantity integer not null, updated_at timestamptz
) on commit drop;
insert into rb_inventory values
  ${vals(snapInventory, colsInv)};

create temp table rb_images (
  id uuid primary key, product_id uuid not null, url text not null, alt varchar,
  kind varchar not null, position integer not null
) on commit drop;
insert into rb_images values
  ${vals(snapImages, colsImg)};

-- ---------------------------------------------------------------- guarda
do $$
declare
  n int; d int;
begin
  select count(*) into n from products;
  if n <> (select count(*) from rb_products) then
    raise exception 'GUARDA: produtos=% (snapshot=%) — catalogo mudou, rollback abortado', n, (select count(*) from rb_products);
  end if;
  select count(*) into n from product_variants;
  if n <> (select count(*) from rb_variants) then
    raise exception 'GUARDA: variantes=% (snapshot=%) — rollback abortado', n, (select count(*) from rb_variants);
  end if;
  select count(*) into n from inventory;
  if n <> (select count(*) from rb_inventory) then
    raise exception 'GUARDA: inventory=% (snapshot=%) — rollback abortado', n, (select count(*) from rb_inventory);
  end if;
  select count(*) into n from product_images;
  if n <> (select count(*) from rb_images) then
    raise exception 'GUARDA: imagens=% (snapshot=%) — rollback abortado', n, (select count(*) from rb_images);
  end if;

  select count(*) into d from products p left join rb_products s on s.id = p.id where s.id is null;
  if d > 0 then raise exception 'GUARDA: % produto(s) fora do snapshot — rollback abortado', d; end if;
  select count(*) into d from product_variants v left join rb_variants s on s.id = v.id where s.id is null;
  if d > 0 then raise exception 'GUARDA: % variante(s) fora do snapshot — rollback abortado', d; end if;
  select count(*) into d from inventory i left join rb_inventory s on s.id = i.id where s.id is null;
  if d > 0 then raise exception 'GUARDA: % registro(s) de inventario fora do snapshot — rollback abortado', d; end if;
  -- imagens: o apply apaga e reinsere (ids novos); o par produto/URL e o que importa
  select count(*) into d from product_images i left join rb_images s on s.product_id = i.product_id and s.url = i.url where s.id is null;
  if d > 0 then raise exception 'GUARDA: % imagem(ns) fora do snapshot — rollback abortado', d; end if;
end $$;

-- -------------------------------------------------------------- restauracao
update products p set
  name = s.name, slug = s.slug, short_description = s.short_description, description = s.description,
  category_id = s.category_id, brand_id = s.brand_id, age_restricted = s.age_restricted,
  featured = s.featured, published = s.published, condicao = s.condicao,
  estado_conservacao = s.estado_conservacao, itens_inclusos = s.itens_inclusos,
  garantia_dias = s.garantia_dias, tags = s.tags,
  updated_at = s.updated_at, published_at = s.published_at
from rb_products s where p.id = s.id;

update product_variants v set
  name = s.name, price_cents = s.price_cents, promo_price_cents = s.promo_price_cents
from rb_variants s where v.id = s.id;

update inventory i set
  physical = s.physical, min_quantity = s.min_quantity, updated_at = s.updated_at
from rb_inventory s
where i.id = s.id and i.reserved = 0;   -- reserva viva nao e tocada

delete from product_images where product_id in (select id from rb_products);
insert into product_images (id, product_id, url, alt, kind, position)
select id, product_id, url, alt, kind, position from rb_images;

commit;

-- ---------------------------------------------------- verificacao pos-rollback
-- Compare estes 4 checksums com manifesto-backup.json (contagens_e_checksums_producao).
set DateStyle = 'ISO, MDY';
set TimeZone = 'UTC';
set extra_float_digits = 3;
select 'products' as tabela, count(*) as linhas,
       md5(coalesce(string_agg(x.linha, '' order by x.ord), '')) as md5_conteudo
  from (select t.id::text ord, t::text linha from products t) x
union all
select 'product_variants', count(*), md5(coalesce(string_agg(x.linha, '' order by x.ord), ''))
  from (select t.id::text ord, t::text linha from product_variants t) x
union all
select 'inventory', count(*), md5(coalesce(string_agg(x.linha, '' order by x.ord), ''))
  from (select t.id::text ord, t::text linha from inventory t) x
union all
select 'product_images', count(*), md5(coalesce(string_agg(x.linha, '' order by x.ord), ''))
  from (select t.id::text ord, t::text linha from product_images t) x;
`;

const outSql = join(DOCS, "rollback-2a-passagem.sql");
writeFileSync(outSql, sql, "utf8");
console.log(`\n=== 4. rollback gerado ===\n  ${outSql} (${Buffer.byteLength(sql)} bytes)`);

// ------------------------------------------------------ 5. TESTA o rollback
const psql = (dbName: string, args: string[]) => {
  const r = spawnSync(join(PGBIN, "psql.exe"), ["-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "-d", dbName, "-v", "ON_ERROR_STOP=1", ...args], { encoding: "utf8", windowsHide: true });
  return { code: r.status, out: `${r.stdout || ""}${r.stderr || ""}` };
};
console.log("\n=== 5. teste do rollback (cluster local) ===");
const t1 = psql("rollback_test", ["-f", outSql]);
console.log(`  rollback no rollback_test: exit=${t1.code}`);
if (t1.code !== 0) { console.log(t1.out.slice(-1500)); throw new Error("rollback falhou"); }
const posRollbackMd5: any = {};
for (const t of TABELAS) posRollbackMd5[t] = await md5De(rb, t);
let iguais = 0;
for (const t of TABELAS) {
  const ok = snapMd5[t] === posRollbackMd5[t];
  if (ok) iguais++;
  console.log(`    ${t.padEnd(18)} snapshot=${snapMd5[t].slice(0, 12)} pos-rollback=${posRollbackMd5[t].slice(0, 12)} ${ok ? "IDENTICO" : "DIVERGENTE"}`);
}
// diff coluna a coluna (epoch = microsegundos exatos)
const dumpInv = async (c: any) => {
  await c.query(`set TimeZone='UTC'`);
  const res = await c.query(`select id::text id, variant_id::text variant_id, physical, reserved, min_quantity,
         extract(epoch from updated_at)::numeric(20,6) upd from inventory order by id`);
  const r = Array.isArray(res) ? res[res.length - 1] : res;
  return r.rows;
};
const invA = await dumpInv(snap);
const invB = await dumpInv(rb);
const difInv: any[] = [];
for (let i = 0; i < Math.max(invA.length, invB.length); i++) {
  const a = invA[i], b = invB[i];
  if (!a || !b) { difInv.push({ motivo: "linha faltando", a, b }); continue; }
  for (const k of ["id", "variant_id", "physical", "reserved", "min_quantity", "upd"]) {
    if (String(a[k]) !== String(b[k])) difInv.push({ id: a.id, coluna: k, snapshot: a[k], pos_rollback: b[k] });
  }
}
console.log(`  diff coluna a coluna em inventory: ${difInv.length} diferenca(s)`);
for (const d of difInv.slice(0, 8)) console.log(`    ${JSON.stringify(d)}`);
console.log(`  tabelas identicas ao snapshot: ${iguais}/${TABELAS.length}`);
const checkOut = t1.out.match(/products\s+\|\s+(\d+)\s+\|\s+([0-9a-f]{32})/);
if (checkOut) console.log(`  verificacao impressa pelo script: products linhas=${checkOut[1]} md5=${checkOut[2].slice(0, 12)}`);

// guarda: catalogo alterado -> rollback tem de abortar sem escrever
const gd = await conn("guard_test");
await gd.connect();
await gd.query(`delete from product_images where id = (select id from product_images order by id limit 1)`);
const antesGuarda = await md5De(gd, "product_images");
const t2 = psql("guard_test", ["-f", outSql]);
const depoisGuarda = await md5De(gd, "product_images");
console.log(`  guarda (catalogo alterado): exit=${t2.code} · esperado != 0 · dados intactos=${antesGuarda === depoisGuarda}`);
const msgGuarda = (t2.out.match(/GUARDA:[^\n]*/g) || []).slice(0, 2).join(" | ");
console.log(`  mensagem: ${msgGuarda || "(sem mensagem de guarda)"}`);
await gd.end();

// -------------------------------------------------------------- 6. evidencia
const evidencia = {
  gerado_em: new Date().toISOString(),
  backup_id: BACKUP_ID,
  dump_sha256: manifesto.dump.sha256,
  snapshot_em: manifesto.snapshot_em,
  arquivo: "docs/migration/rollback-2a-passagem.sql",
  bytes: Buffer.byteLength(sql),
  metodo: "temp tables com o estado do snapshot + UPDATE por id + delete/insert das imagens, tudo em UMA transacao com guarda de formato",
  teste: {
    cluster: "PG17 local, porta 54329 (nada em producao)",
    apply_simulado: { caminho_sku: simSku, caminho_slug: simSlug, imagens_reinseridas: simImgs, inventory_reescritas: simInv },
    md5_snapshot: snapMd5,
    md5_pos_apply: posMd5,
    md5_pos_rollback: posRollbackMd5,
    tabelas_identicas_ao_snapshot: iguais,
    veredito: iguais === TABELAS.length ? "ROLLBACK RESTAURA O SNAPSHOT BYTE A BYTE" : "DIVERGENCIA",
    guarda_testada: {
      cenario: "catalogo alterado (1 imagem removida) antes do rollback",
      exit_code: t2.code,
      abortou: t2.code !== 0,
      dados_intactos: antesGuarda === depoisGuarda,
      mensagem: msgGuarda,
    },
  },
  escopo: "products, product_variants, inventory, product_images — brands e categories NAO sao tocadas",
  exclusao_deliberada: "inventory.reserved nao e restaurado (o apply nunca escreve esse campo; reserva viva nao pode ser cancelada por rollback)",
};
writeFileSync(join(DOCS, "APPLY-2A-ROLLBACK-EVIDENCIA.json"), JSON.stringify(evidencia, null, 2) + "\n", "utf8");
console.log(`\n=== 6. evidencia ===\n  docs/migration/APPLY-2A-ROLLBACK-EVIDENCIA.json`);
console.log(`  veredito: ${evidencia.teste.veredito}`);
console.log(`  guarda: abortou=${evidencia.teste.guarda_testada.abortou} · dados intactos=${evidencia.teste.guarda_testada.dados_intactos}`);

await rb.end();
await snap.end();
await localPool.end();
pg("pg_ctl.exe", ["-D", join(SCRATCH, "data"), "-m", "fast", "-w", "-t", "60", "stop"], { stdio: "ignore" });
console.log(`  cluster local derrubado: ${(await esperaPortaFechada(PORT, 30_000)) ? "SIM" : "NAO"}`);
