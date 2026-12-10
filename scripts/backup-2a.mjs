// file: scripts/backup-2a.mjs, target: Node 18+
// purpose: BACKUP VALIDADO das 4 tabelas do catalogo (2a passagem).
//
//          1) pg_dump consistente (--serializable-deferrable) de products,
//             product_variants, inventory, product_images (+ brands/categories,
//             das quais as 4 dependem por FK);
//          2) RESTORE TEST de verdade: initdb de um cluster PG17 local, pg_restore
//             do dump, e comparacao de contagens + checksum de conteudo;
//          3) manifesto JSON com timestamp, contagens, checksums e o caminho.
//
//          Somente leitura no banco de PRODUCAO (o dump e uma exportacao).
//
//          uso: node scripts/backup-2a.mjs
//          env: AAENV (padrao %LOCALAPPDATA%\Temp\opencode\aaenv)
//                BACKUP_ID (opcional; padrao apply2a-<timestamp>)
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(REPO, "apps/api/package.json"));
const { Client } = require("pg");

const AAENV = process.env.AAENV ?? "C:/Users/Henryxin7/AppData/Local/Temp/opencode/aaenv";
const PGBIN = `${AAENV}/pg17/pgsql/bin`;
const PORT = Number(process.env.PGLITE_PORT ?? 54329);
const TABELAS = ["products", "product_variants", "inventory", "product_images"];
const DEPENDENCIAS = ["brands", "categories"];

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
const TS = stamp();
const BACKUP_ID = process.env.BACKUP_ID ?? `apply2a-${TS}`;
const DIR = join(AAENV, "backups", BACKUP_ID);
mkdirSync(DIR, { recursive: true });
const DUMP = join(DIR, "catalogo-4tablas.dump");
const SCRATCH = join(DIR, "restore-test");

const vars = {};
for (const line of readFileSync(join(AAENV, "prod-ddl.env"), "utf8").split(/\r?\n/)) {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
  if (m) vars[m[1]] = m[2].replace(/^"(.*)"$/s, "$1");
}
const URL = vars.DATABASE_URL;

const pg = (bin, args, opts = {}) => {
  const r = spawnSync(join(PGBIN, bin), args, { encoding: "utf8", windowsHide: true, ...opts });
  if (r.status !== 0) {
    throw new Error(`${bin} falhou (${r.status}): ${(r.stderr || r.stdout || "").slice(0, 900)}`);
  }
  return r.stdout;
};

/** Espera a porta aceitar conexao TCP. */
function esperaPorta(porta, timeoutMs) {
  const fim = Date.now() + timeoutMs;
  return new Promise((resolveP, rejectP) => {
    const tentar = () => {
      const s = require("node:net").connect(porta, "127.0.0.1");
      s.once("connect", () => { s.destroy(); resolveP(true); });
      s.once("error", () => {
        s.destroy();
        if (Date.now() > fim) rejectP(new Error(`porta ${porta} nao abriu em ${timeoutMs} ms`));
        else setTimeout(tentar, 400);
      });
    };
    tentar();
  });
}

async function esperaPortaFechada(porta, timeoutMs) {
  const fim = Date.now() + timeoutMs;
  for (;;) {
    const ok = await new Promise((r) => {
      const s = require("node:net").connect(porta, "127.0.0.1");
      s.once("connect", () => { s.destroy(); r(true); });
      s.once("error", () => { s.destroy(); r(false); });
    });
    if (!ok) return true;
    if (Date.now() > fim) return false;
    await new Promise((r) => setTimeout(r, 400));
  }
}

// ------------------------------------------------------------------ 1. ambiente
console.log("=== 1. identificacao do ambiente ===");
const c = new Client({ connectionString: URL.replace(/[?&]sslmode=[^&]*/, "").replace(/[?&]$/, ""), ssl: { rejectUnauthorized: false } });
await c.connect();
const ident = (await c.query(`select current_database() db, current_user usr, version() versao, now() agora, pg_is_in_recovery() em_recuperacao`)).rows[0];
const proj = { supabase: "psswdwsvybsqrflhpuqx", pooler: "aws-1-ca-central-1.pooler.supabase.com", modo: "session mode (5432) — ACL airsoft_ddl" };
console.log(`  database=${ident.db} · user=${ident.usr} · ${ident.versao.split(" ").slice(0, 2).join(" ")}`);
console.log(`  agora no servidor=${ident.agora.toISOString()} · em recuperacao=${ident.em_recuperacao}`);

// contagens + checksum de conteudo (ordem por PK -> determinista)
const checksums = async (client) => {
  await client.query(`set DateStyle = 'ISO, MDY'; set TimeZone = 'UTC'; set extra_float_digits = 3;`);
  const out = {};
  for (const t of TABELAS) {
    const n = (await client.query(`select count(*)::int n from ${t}`)).rows[0].n;
    const md5 = (await client.query(`select md5(coalesce(string_agg(x.linha, '' order by x.ord),'')) h from (select t.id::text ord, t::text linha from ${t} t) x`)).rows[0].h;
    out[t] = { linhas: n, md5_conteudo: md5 };
  }
  return out;
};
const antes = await checksums(c);
console.log("\n=== 2. estado de producao (contagens + checksum de conteudo) ===");
for (const t of TABELAS) console.log(`  ${t.padEnd(18)} linhas=${String(antes[t].linhas).padStart(4)} md5=${antes[t].md5_conteudo}`);
const marcas = (await c.query(`select count(*)::int n from brands`)).rows[0].n;
const cats = (await c.query(`select count(*)::int n from categories`)).rows[0].n;
console.log(`  (dependencias no dump) brands=${marcas} categories=${cats}`);

// Checksum POR COLUNA: e o que permite dizer "qual coluna divergiu" quando o
// gate aborta por drift. Sem isso, o gate so sabe que a tabela inteira mudou
// (o caso do updated_at tocado por um teste E2E de outra sessao).
const checksumsPorColuna = async (client) => {
  await client.query(`set DateStyle = 'ISO, MDY'; set TimeZone = 'UTC'; set extra_float_digits = 3;`);
  const out = {};
  for (const t of TABELAS) {
    const cols = (await client.query(
      `select column_name from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position`,
      [t],
    )).rows.map((r) => r.column_name);
    out[t] = {};
    for (const c of cols) {
      const h = (await client.query(
        `select md5(coalesce(string_agg(x.v, '' order by x.ord),'')) h from (select t.id::text ord, t."${c}"::text v from ${t} t) x`,
      )).rows[0].h;
      out[t][c] = h;
    }
  }
  return out;
};
const colunasPorTabela = {};
const porColuna = await checksumsPorColuna(c);
for (const t of TABELAS) colunasPorTabela[t] = Object.keys(porColuna[t]);
console.log(`  checksums por coluna: ${TABELAS.map((t) => `${t}=${colunasPorTabela[t].length}`).join(" · ")}`);

// Snapshot linha a linha: e o que permite, no gate, dizer "a linha X da coluna Y
// mudou de A para B" em vez de apenas "a tabela divergiu". Fica em arquivo
// separado do manifesto (o manifesto continua curto e legivel).
const md5PorLinha = async (client) => {
  await client.query(`set DateStyle = 'ISO, MDY'; set TimeZone = 'UTC'; set extra_float_digits = 3;`);
  const out = {};
  for (const t of TABELAS) {
    const res = await client.query(`select t.id::text id, md5(t::text) h from ${t} t`);
    out[t] = Object.fromEntries(res.rows.map((r) => [r.id, r.h]));
  }
  return out;
};
const md5Linhas = await md5PorLinha(c);
// Snapshot linha a linha, com TODOS os valores no MESMO texto que o Postgres
// devolve (`col::text`). Pegar via driver (Date -> ISO) divergiria do texto do
// servidor (timestamp tem precisao de microssegundos) e o gate acusaria
// divergencia falsa em 566 linhas.
await c.query(`set DateStyle = 'ISO, MDY'; set TimeZone = 'UTC'; set extra_float_digits = 3;`);
const linhasSnapshot = {};
for (const t of TABELAS) {
  const cols = colunasPorTabela[t];
  const lista = cols.map((col) => `t."${col}"::text as "${col}"`).join(", ");
  const res = await c.query(`select t.id::text as id, ${lista} from ${t} t order by t.id`);
  linhasSnapshot[t] = res.rows.map((r) => {
    const o = { id: r.id };
    for (const col of cols) o[col] = r[col] === null ? null : String(r[col]);
    return o;
  });
}
const SNAPSHOT_LINHAS = join(DIR, "snapshot-linhas.json");
writeFileSync(SNAPSHOT_LINHAS, JSON.stringify({ gerado_em: new Date().toISOString(), tabelas: linhasSnapshot }, null, 2) + "\n", "utf8");
console.log(`  snapshot linha a linha: ${SNAPSHOT_LINHAS} (${readFileSync(SNAPSHOT_LINHAS).length} B)`);

// ------------------------------------------------------------------ 3. pg_dump
console.log("\n=== 3. pg_dump --serializable-deferrable ===");
const t0 = Date.now();
pg("pg_dump.exe", [
  "-h", "127.0.0.1", "--no-password", "-Z", "6", "--format=custom", "--serializable-deferrable",
  "--file", DUMP, "--dbname", URL,
  "-t", "products", "-t", "product_variants", "-t", "inventory", "-t", "product_images",
  "-t", "brands", "-t", "categories",
]);
const ms = Date.now() - t0;
const dumpBytes = readFileSync(DUMP).length;
const dumpSha = createHash("sha256").update(readFileSync(DUMP)).digest("hex");
console.log(`  dump: ${DUMP}`);
console.log(`  bytes=${dumpBytes} · sha256=${dumpSha} · ${ms} ms`);

// ------------------------------------------------------------------ 4. restore test
console.log("\n=== 4. restore test (cluster PG17 local descartavel) ===");
if (existsSync(join(SCRATCH, "data", "postmaster.pid"))) {
  console.log("  cluster anterior detectado -> stop antes de recriar");
  spawnSync(join(PGBIN, "pg_ctl.exe"), ["-D", join(SCRATCH, "data"), "-m", "fast", "-w", "-t", "60", "stop"], { encoding: "utf8", windowsHide: true, stdio: "ignore" });
  await esperaPortaFechada(PORT, 30_000);
}
rmSync(SCRATCH, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
mkdirSync(SCRATCH, { recursive: true });
pg("initdb.exe", ["-D", join(SCRATCH, "data"), "-U", "postgres", "-A", "trust", "--encoding=UTF8", "--locale=C"], { stdio: "pipe" });
console.log("  initdb: ok");
// stdio:"ignore" — no Windows o postgres.exe filho herda o stdout do pg_ctl e o
// spawnSync esperaria EOF que so chega quando o servidor morre.
pg("pg_ctl.exe", ["-D", join(SCRATCH, "data"), "-l", join(SCRATCH, "server.log"), "-o", `-p ${PORT} -h 127.0.0.1 -c listen_addresses=127.0.0.1`, "-w", "-t", "120", "start"], { stdio: "ignore" });
await esperaPorta(PORT, 60_000);
console.log(`  cluster up em 127.0.0.1:${PORT}`);
pg("createdb.exe", ["-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "restore_test"]);
pg("pg_restore.exe", ["-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "-d", "restore_test", "--no-owner", "--no-privileges", "--exit-on-error", DUMP], { stdio: "pipe" });
console.log("  pg_restore: ok (sem erro, --exit-on-error)");

const c2 = new Client({ connectionString: `postgres://postgres@127.0.0.1:${PORT}/restore_test` });
await c2.connect();
const depois = await checksums(c2);
console.log("\n  tabela              | producao        | restaurado      | igual");
let iguais = 0;
for (const t of TABELAS) {
  const a = antes[t], b = depois[t];
  const ok = a.linhas === b.linhas && a.md5_conteudo === b.md5_conteudo;
  if (ok) iguais++;
  console.log(`  ${t.padEnd(18)} | ${String(a.linhas).padStart(4)} ${a.md5_conteudo.slice(0, 8)} | ${String(b.linhas).padStart(4)} ${b.md5_conteudo.slice(0, 8)} | ${ok ? "SIM" : "NAO"}`);
}
const porColunaRestaurado = await checksumsPorColuna(c2);
let colunasDivergentes = 0;
for (const t of TABELAS) {
  for (const c of colunasPorTabela[t]) {
    if (porColuna[t][c] !== porColunaRestaurado[t][c]) {
      colunasDivergentes++;
      console.log(`  ! coluna divergente no restaurado: ${t}.${c}`);
    }
  }
}
console.log(`  checksum por coluna: ${colunasDivergentes === 0 ? "TODAS IDENTICAS" : `${colunasDivergentes} divergente(s)`}`);
const orfaos = (await c2.query(`select
  (select count(*)::int from inventory i left join product_variants v on v.id = i.variant_id where v.id is null) as inv_orfao,
  (select count(*)::int from product_variants v left join products p on p.id = v.product_id where p.id is null) as var_orfao,
  (select count(*)::int from product_images im left join products p on p.id = im.product_id where p.id is null) as img_orfao,
  (select count(*)::int from products p left join categories c on c.id = p.category_id where c.id is null) as prod_sem_cat,
  (select count(*)::int from products p left join brands b on b.id = p.brand_id where p.brand_id is not null and b.id is null) as prod_sem_marca`)).rows[0];
console.log(`  integridade referencial no restaurado: ${JSON.stringify(orfaos)}`);
await c2.end();

pg("pg_ctl.exe", ["-D", join(SCRATCH, "data"), "-m", "fast", "-w", "-t", "60", "stop"], { stdio: "ignore" });
const fechou = await esperaPortaFechada(PORT, 30_000);
console.log(`  cluster de teste derrubado: ${fechou ? "SIM" : "NAO"}`);
await c.end();

// ------------------------------------------------------------------ 5. manifesto
const manifesto = {
  backup_id: BACKUP_ID,
  criado_em: new Date().toISOString(),
  snapshot_em: ident.agora.toISOString(),
  ambiente: {
    projeto_supabase: proj.supabase,
    pooler: proj.pooler,
    database: ident.db,
    usuario: ident.usr,
    versao_postgres: ident.versao.split(" ").slice(0, 2).join(" "),
    modo: proj.modo,
    servidor_agora: ident.agora.toISOString(),
  },
  ferramenta: { pg_dump: "17.12", pg_restore: "17.12", initdb: "17.12" },
  dump: { caminho: DUMP, bytes: dumpBytes, sha256: dumpSha, formato: "custom (-Fc), compressao zlib nivel 6", consistencia: "--serializable-deferrable" },
  tabelas_alvo: TABELAS,
  tabelas_dependencia_no_dump: DEPENDENCIAS,
  contagens_e_checksums_producao: antes,
  checksums_por_coluna: porColuna,
  colunas_por_tabela: colunasPorTabela,
  md5_por_linha: md5Linhas,
  snapshot_linhas: SNAPSHOT_LINHAS,
  contagens_dependencias: { brands: marcas, categories: cats },
  restore_test: {
    executado: true,
    metodo: "initdb de cluster PG17 local + pg_restore --exit-on-error + comparacao de contagem e md5 de conteudo ordenado por PK (DateStyle/TimeZone fixos) prod vs restaurado + comparacao de md5 POR COLUNA + checagem de orfaos de FK",
    cluster_local: { porta: PORT, dados: join(SCRATCH, "data"), derrubado: fechou },
    tabelas_identicas: iguais,
    tabelas_total: TABELAS.length,
    colunas_divergentes_no_restaurado: colunasDivergentes,
    orfaos_no_restaurado: orfaos,
    veredito: iguais === TABELAS.length ? "RESTAURAVEL E IDENTICO" : "DIVERGENCIA",
  },
  rollback: {
    primario: "restaurar as 4 tabelas a partir deste dump (pg_restore --data-only em transacao, ordem: product_images, inventory, product_variants, products)",
    secundario: "docs/migration/rollback-2a-passagem.sql (gerado deste dump por scripts/gen-rollback-2a.mts)",
    terciario: "reaplicar catalogo-import.csv (1a passagem, idempotente) para reverter categoria/marca/preco/estoque/imagens",
    detalhe: "docs/migration/APPLY-2A-PACOTE.md — secao de rollback",
  },
};
writeFileSync(join(DIR, "manifesto-backup.json"), JSON.stringify(manifesto, null, 2) + "\n", "utf8");
console.log(`\n=== 5. manifesto ===`);
console.log(`  ${join(DIR, "manifesto-backup.json")}`);
console.log(`  backup_id=${manifesto.backup_id}`);
console.log(`  veredito do restore test: ${manifesto.restore_test.veredito}`);
console.log(`  dump sha256=${dumpSha}`);
