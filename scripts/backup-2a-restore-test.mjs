// file: scripts/backup-2a-restore-test.mjs, target: Node 18+
// purpose: RESTORE TEST real do dump de catalogo (apply 2a).
//          initdb de cluster PG17 local -> pg_restore --exit-on-error ->
//          comparacao de contagem + md5 de conteudo (prod vs restaurado) ->
//          checagem de orfaos de FK -> derruba o cluster -> grava manifesto.
//
//          Por que stdio:"ignore" no pg_ctl: no Windows o postgres.exe filho
//          herda o handle do stdout do pg_ctl; com stdout em pipe o spawnSync
//          espera EOF que so chega quando o servidor morre -> travamento.
//
//          Nada disso toca producao: e tudo em cluster PG17 local.
//
//          uso: node scripts/backup-2a-restore-test.mjs
//          env: AAENV (padrao %LOCALAPPDATA%\Temp\opencode\aaenv)
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(REPO, "apps/api/package.json"));
const { Client } = require("pg");

const AAENV = process.env.AAENV ?? "C:/Users/Henryxin7/AppData/Local/Temp/opencode/aaenv";
const PGBIN = `${AAENV}/pg17/pgsql/bin`;
const PORT = 54329;
const BACKUP_DIR = join(AAENV, "backups", "apply2a-20261209-145106");
const DUMP = join(BACKUP_DIR, "catalogo-4tablas.dump");
const SCRATCH = join(BACKUP_DIR, "restore-test");
const TABELAS = ["products", "product_variants", "inventory", "product_images"];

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
  return new Promise((resolve, reject) => {
    const tentar = () => {
      const s = require("node:net").connect(porta, "127.0.0.1");
      s.once("connect", () => { s.destroy(); resolve(true); });
      s.once("error", () => {
        s.destroy();
        if (Date.now() > fim) reject(new Error(`porta ${porta} nao abriu em ${timeoutMs} ms`));
        else setTimeout(tentar, 400);
      });
    };
    tentar();
  });
}

async function esperaPortaFechada(porta, timeoutMs) {
  const fim = Date.now() + timeoutMs;
  for (;;) {
    const ok = await new Promise((resolve) => {
      const s = require("node:net").connect(porta, "127.0.0.1");
      s.once("connect", () => { s.destroy(); resolve(true); });
      s.once("error", () => { s.destroy(); resolve(false); });
    });
    if (!ok) return true;
    if (Date.now() > fim) return false;
    await new Promise((r) => setTimeout(r, 400));
  }
}

/** Checksum de conteudo: md5 das linhas ordenadas pela PK, com settings fixos. */
async function checksums(client) {
  await client.query(`set DateStyle = 'ISO, MDY'; set TimeZone = 'UTC'; set extra_float_digits = 3;`);
  const out = {};
  for (const t of TABELAS) {
    const n = (await client.query(`select count(*)::int n from ${t}`)).rows[0].n;
    const md5 = (await client.query(
      `select md5(coalesce(string_agg(x.linha, '' order by x.ord),'')) h
         from (select t.id::text ord, t::text linha from ${t} t) x`,
    )).rows[0].h;
    out[t] = { linhas: n, md5_conteudo: md5 };
  }
  return out;
}

const dumpBytes = readFileSync(DUMP).length;
const dumpSha = createHash("sha256").update(readFileSync(DUMP)).digest("hex");
console.log(`=== dump ===\n  ${DUMP}\n  bytes=${dumpBytes} sha256=${dumpSha}`);

// ---------------------------------------------------------------- 1. producao
const vars = {};
for (const line of readFileSync(join(AAENV, "prod-ddl.env"), "utf8").split(/\r?\n/)) {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
  if (m) vars[m[1]] = m[2].replace(/^"(.*)"$/s, "$1");
}
const c = new Client({
  connectionString: vars.DATABASE_URL.replace(/[?&]sslmode=[^&]*/, "").replace(/[?&]$/, ""),
  ssl: { rejectUnauthorized: false },
});
await c.connect();
const ident = (await c.query(`select current_database() db, current_user usr, version() versao, now() agora`)).rows[0];
const antes = await checksums(c);
const marcas = (await c.query(`select count(*)::int n from brands`)).rows[0].n;
const cats = (await c.query(`select count(*)::int n from categories`)).rows[0].n;
console.log(`\n=== 1. producao (somente leitura) ===`);
console.log(`  database=${ident.db} user=${ident.usr} ${ident.versao.split(" ").slice(0, 2).join(" ")} server_now=${ident.agora.toISOString()}`);
for (const t of TABELAS) console.log(`  ${t.padEnd(18)} linhas=${String(antes[t].linhas).padStart(4)} md5=${antes[t].md5_conteudo}`);
console.log(`  dependencias: brands=${marcas} categories=${cats}`);

// ------------------------------------------------------- 2. cluster de teste
console.log(`\n=== 2. cluster de teste (PG17 local, porta ${PORT}) ===`);
if (existsSync(join(SCRATCH, "data", "postmaster.pid"))) {
  console.log("  cluster anterior detectado -> stop antes de recriar");
  spawnSync(join(PGBIN, "pg_ctl.exe"), ["-D", join(SCRATCH, "data"), "-m", "fast", "-w", "-t", "60", "stop"], { encoding: "utf8", windowsHide: true, stdio: "ignore" });
  await esperaPortaFechada(PORT, 30_000);
}
rmSync(SCRATCH, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
mkdirSync(SCRATCH, { recursive: true });
pg("initdb.exe", ["-D", join(SCRATCH, "data"), "-U", "postgres", "-A", "trust", "--encoding=UTF8", "--locale=C"], { stdio: "pipe" });
console.log("  initdb: ok");
pg("pg_ctl.exe", ["-D", join(SCRATCH, "data"), "-l", join(SCRATCH, "server.log"), "-o", `-p ${PORT} -h 127.0.0.1 -c listen_addresses=127.0.0.1`, "-w", "-t", "60", "start"], { stdio: "ignore" });
await esperaPorta(PORT, 60_000);
console.log(`  cluster up em 127.0.0.1:${PORT}`);

pg("createdb.exe", ["-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "restore_test"], { stdio: "pipe" });
console.log("  createdb restore_test: ok");

console.log("\n=== 3. pg_restore --exit-on-error ===");
const t0 = Date.now();
pg("pg_restore.exe", ["-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "-d", "restore_test", "--no-owner", "--no-privileges", "--exit-on-error", DUMP], { stdio: "pipe" });
console.log(`  pg_restore: ok, sem erro (${Date.now() - t0} ms)`);

// ------------------------------------------------------------ 4. comparacao
const c2 = new Client({ connectionString: `postgres://postgres@127.0.0.1:${PORT}/restore_test` });
await c2.connect();
const depois = await checksums(c2);
console.log("\n=== 4. comparacao prod x restaurado ===");
console.log("  tabela              | producao        | restaurado      | igual");
let iguais = 0;
for (const t of TABELAS) {
  const a = antes[t], b = depois[t];
  const ok = a.linhas === b.linhas && a.md5_conteudo === b.md5_conteudo;
  if (ok) iguais++;
  console.log(`  ${t.padEnd(18)} | ${String(a.linhas).padStart(4)} ${a.md5_conteudo.slice(0, 8)} | ${String(b.linhas).padStart(4)} ${b.md5_conteudo.slice(0, 8)} | ${ok ? "SIM" : "NAO"}`);
}
const orfaos = (await c2.query(`select
  (select count(*)::int from inventory i left join product_variants v on v.id = i.variant_id where v.id is null) as inv_orfao,
  (select count(*)::int from product_variants v left join products p on p.id = v.product_id where p.id is null) as var_orfao,
  (select count(*)::int from product_images im left join products p on p.id = im.product_id where p.id is null) as img_orfao,
  (select count(*)::int from products p left join categories c on c.id = p.category_id where c.id is null) as prod_sem_cat,
  (select count(*)::int from products p left join brands b on b.id = p.brand_id where p.brand_id is not null and b.id is null) as prod_sem_marca,
  (select count(*)::int from products p left join brands b on b.id = p.brand_id where b.id is null) as prod_marca_nula`)).rows[0];
console.log(`  integridade referencial no restaurado: ${JSON.stringify(orfaos)}`);
await c2.end();
await c.end();

pg("pg_ctl.exe", ["-D", join(SCRATCH, "data"), "-m", "fast", "-w", "-t", "60", "stop"], { stdio: "ignore" });
const fechou = await esperaPortaFechada(PORT, 30_000);
console.log(`\n=== 5. cluster derrubado: ${fechou ? "SIM" : "NAO (porta ainda aberta)"} (o dump permanece) ===`);

// ------------------------------------------------------------- 6. manifesto
const manifesto = {
  backup_id: "apply2a-20261209-145106",
  criado_em: new Date().toISOString(),
  snapshot_em: ident.agora.toISOString(),
  veredito_backup_validado: iguais === TABELAS.length ? "VALIDADO" : "DIVERGENCIA",
  ambiente: {
    projeto_supabase: "psswdwsvybsqrflhpuqx",
    pooler: "aws-1-ca-central-1.pooler.supabase.com",
    modo: "session mode (5432) — ACL airsoft_ddl",
    database: ident.db,
    usuario: ident.usr,
    versao_postgres_servidor: ident.versao.split(" ").slice(0, 2).join(" "),
    versao_ferramentas: "pg_dump/pg_restore/initdb 17.12",
    producao: true,
  },
  dump: {
    caminho: DUMP,
    bytes: dumpBytes,
    sha256: dumpSha,
    formato: "custom (-Fc), compressao zlib nivel 6",
    consistencia: "--serializable-deferrable (snapshot unico das 6 tabelas)",
    tabelas_alvo: TABELAS,
    tabelas_dependencia: ["brands", "categories"],
    motivo_dependencias: "FK products.brand_id -> brands.id e products.category_id -> categories.id",
  },
  contagens_e_checksums_producao: antes,
  contagens_dependencias: { brands: marcas, categories: cats },
  restore_test: {
    executado: true,
    metodo: "initdb de cluster PG17 local + pg_restore --exit-on-error + md5 de conteudo ordenado por PK (DateStyle/TimeZone fixos) prod vs restaurado + checagem de orfaos de FK",
    cluster_local: { porta: PORT, dados: join(SCRATCH, "data"), derrubado: fechou },
    tabelas_identicas: iguais,
    tabelas_total: TABELAS.length,
    orfaos_no_restaurado: orfaos,
    veredito: iguais === TABELAS.length ? "RESTAURAVEL E IDENTICO" : "DIVERGENCIA",
  },
  rollback: {
    primario: "pg_restore --data-only a partir deste dump, em transacao, ordem: product_images, inventory, product_variants, products (FK)",
    secundario: "reaplicar catalogo-import.csv (1a passagem, idempotente)",
    detalhe: "docs/migration/APPLY-2A-PACOTE.md — secao de rollback",
  },
};
writeFileSync(join(BACKUP_DIR, "manifesto-backup.json"), JSON.stringify(manifesto, null, 2) + "\n", "utf8");
console.log(`\n=== 6. manifesto ===\n  ${join(BACKUP_DIR, "manifesto-backup.json")}`);
console.log(`  veredito=${manifesto.veredito_backup_validado} · restore=${manifesto.restore_test.veredito}`);
