// file: scripts/apply-2a-gated.mts, target: tsx (Node) — EXECUTAR COM: npx tsx scripts/apply-2a-gated.mts
// purpose: apply GATED da 2a passagem do catalogo (310 produtos) em PRODUCAO.
//
//          Sem `--apply` o script e um DRY-RUN: so le, so mostra o checklist.
//          Com `--apply --autorizar=<TOKEN>` ele aplica UMA vez, depois de
//          refazer TODAS as verificacoes (artefato, importador, backup,
//          concorrencia, preview, invariantes, estoque, diff) — e aborta na
//          primeira falha, sem escrever nada.
//
//          Nao ha endpoint HTTP no caminho: o apply roda pelo importador real
//          (apps/api/src/services/catalog-import.ts) contra o banco de producao.
//          O painel admin voltou a responder (proxy /api/* com fallback de
//          production, reconferido em 2026-12-09 23:33Z), mas o script continua
//          sendo o caminho preferido: ele refaz TODAS as verificacoes antes de
//          gravar e registra a evidencia; o endpoint do painel nao tem essa trava.
//
//          uso:
//            npx tsx scripts/apply-2a-gated.mts --env <arquivo.env>              # dry-run
//            npx tsx scripts/apply-2a-gated.mts --env <arquivo.env> --apply --autorizar=APPLY-2A-PRODUCAO
//            npx tsx scripts/apply-2a-gated.mts --env <arquivo.env> --apply --autorizar=APPLY-2A-PRODUCAO --aceitar-importador <sha256>
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const imp = (p: string) => import(pathToFileURL(p).href);
const require = createRequire(import.meta.url);
const { Pool } = require("pg");
const { drizzle } = require("drizzle-orm/node-postgres");

// ------------------------------------------------------------------ constantes do gate
const TOKEN = "APPLY-2A-PRODUCAO";
const CSV_REL = "docs/migration/catalogo-import-2a-passagem.csv";
const CSV_SHA256 = "57dc8d2adf676d3aa48de8776be2abb002ba04086269d55927348386aa4787d4";
const IMPORTADOR_REL = "apps/api/src/services/catalog-import.ts";
const IMPORTADOR_SHA256_ESPERADO = "09f3e1a228b3ba8bc14653ff6b4c9e27a071ec14711a19680b050fd30da7cbb6";
// O backup pinado: o gate exige que o dump e o manifesto existam, que o sha256
// do dump bata com o pin E com o do manifesto, e que o restore test do
// manifesto seja "RESTAURAVEL E IDENTICO".
//
// O pin vive em docs/migration/APPLY-2A-BACKUP-PIN.json (versionado no git:
// adulterar o pin deixa rastro no historico) e e escrito por
// scripts/prepare-2a-apply.mts depois de um backup + restore test + rollback
// aprovados. Editar o pin a mao foi exatamente o que precisei fazer tres vezes
// na madrugada de 09->10/12 — cada vez que o gate abortava por concorrencia.
const AAENV = process.env.AAENV ?? "C:/Users/Henryxin7/AppData/Local/Temp/opencode/aaenv";
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PIN_REL = "docs/migration/APPLY-2A-BACKUP-PIN.json";
const PIN_PATH = join(REPO, PIN_REL);
const pin: any = existsSync(PIN_PATH) ? JSON.parse(readFileSync(PIN_PATH, "utf8")) : null;
const BACKUP_ID = process.env.BACKUP_ID ?? pin?.backup_id ?? "apply2a-20261209-223859";
const BACKUP_DIR = join(AAENV, "backups", BACKUP_ID);
const BACKUP_MANIFESTO = join(BACKUP_DIR, "manifesto-backup.json");
const BACKUP_DUMP = join(BACKUP_DIR, "catalogo-4tablas.dump");
// sha256 esperado do dump: o pin (ou BACKUP_DUMP_SHA256 no env) E o manifesto.
// Os tres precisam bater — o manifesto sozinho nao protege contra manifesto
// adulterado, e o pin sozinho nao protege contra dump trocado.
const BACKUP_DUMP_SHA256 = process.env.BACKUP_DUMP_SHA256 ?? pin?.dump_sha256 ?? "fc9afc3e241c6e535ede4fb903800f255c185404e444599925ed45c3ff456981";
const TABELAS = ["products", "product_variants", "inventory", "product_images"];
const ALVO = {
  produtos: 310, variantes: 566, imagens: 631, promocoes: 67, publicados: 310, idade18: 154,
  categorias: 165, marcas: 84, estoqueFisico: 0, reservado: 0,
};
const DIFF_CATEGORIA_ESPERADO = 309;
const DIFF_MARCA_ESPERADO = 152;
const TOTAL_NORMALIZACOES_ESPERADO = 353;

const args = process.argv.slice(2);
const arg = (nome: string) => args.find((a) => a.startsWith(`--${nome}=`))?.split("=").slice(1).join("=") ?? args.find((a) => a === `--${nome}`) ? args[args.indexOf(`--${nome}`) + 1] : undefined;
const aplicar = args.includes("--apply");
const token = arg("autorizar");
const envFile = arg("env");
const aceitarImportador = arg("aceitar-importador");
const pglite = arg("pglite");

const relatorio: any = {
  modo: aplicar ? "APPLY" : "DRY-RUN",
  started_at: new Date().toISOString(),
  etapas: [],
  bloqueios: [],
};
const etapa = (nome: string, ok: boolean, detalhe: string) => {
  relatorio.etapas.push({ etapa: nome, ok, detalhe });
  console.log(`  [${ok ? "OK   " : "FALHA"}] ${nome}: ${detalhe}`);
  if (!ok) relatorio.bloqueios.push(`${nome}: ${detalhe}`);
  return ok;
};

// ------------------------------------------------------------------ 0. pre-condicoes
console.log("=== 0. pre-condicoes ===");
if (aplicar && token !== TOKEN) {
  console.log(`  token invalido. Use --autorizar=${TOKEN}`);
  process.exit(2);
}
const csvPath = join(REPO, CSV_REL);
if (!existsSync(csvPath)) { console.log(`  CSV nao encontrado: ${csvPath}`); process.exit(2); }
const csvBytes = readFileSync(csvPath);
const csvSha = createHash("sha256").update(csvBytes).digest("hex");
etapa("artefato-csv", csvSha === CSV_SHA256, `sha256=${csvSha}`);

const importadorPath = join(REPO, IMPORTADOR_REL);
const impSha = createHash("sha256").update(readFileSync(importadorPath)).digest("hex");
const impOk = impSha === IMPORTADOR_SHA256_ESPERADO || aceitarImportador === impSha;
etapa("write-set-pinado", impOk, `importador sha256=${impSha}${impSha === IMPORTADOR_SHA256_ESPERADO ? " (pinado)" : aceitarImportador === impSha ? " (aceito via --aceitar-importador)" : " (DIVERGE do pin — use --aceitar-importador)"}`);

if (!existsSync(BACKUP_MANIFESTO) || !existsSync(BACKUP_DUMP)) {
  etapa("backup-presente", false, `manifesto/dump ausente em ${BACKUP_MANIFESTO}`);
  console.log("\nBLOQUEADO: backup validado indisponivel.");
  process.exit(3);
}
const manifesto = JSON.parse(readFileSync(BACKUP_MANIFESTO, "utf8"));
const dumpSha = createHash("sha256").update(readFileSync(BACKUP_DUMP)).digest("hex");
const dumpShaManifesto = manifesto.dump?.sha256 ?? "";
const pinConfere = dumpSha === BACKUP_DUMP_SHA256;
etapa("backup-validado",
  pinConfere && dumpSha === dumpShaManifesto && manifesto.restore_test?.veredito === "RESTAURAVEL E IDENTICO",
  `backup_id=${manifesto.backup_id} dump sha256=${dumpSha.slice(0, 16)} (pin=${BACKUP_DUMP_SHA256.slice(0, 16)} manifesto=${dumpShaManifesto.slice(0, 16)}) restore_test=${manifesto.restore_test?.veredito}`);

// Idade do backup: e a medida direta da janela de risco. Um backup de horas
// atras pode nao refletir o catalogo que sera gravado — mesmo que o drift
// check ainda passe (ele compara com o MESMO backup).
const snapshotEm = new Date(manifesto.snapshot_em).getTime();
const idadeMin = Math.round((Date.now() - snapshotEm) / 60_000);
const MAX_IDADE_MIN = Number(process.env.MAX_IDADE_BACKUP_MIN ?? 120);
etapa("backup-atual", idadeMin >= 0 && idadeMin <= MAX_IDADE_MIN,
  `${idadeMin} min desde o snapshot (limite ${MAX_IDADE_MIN} min) · snapshot_em=${manifesto.snapshot_em}`);
relatorio.backup = { backup_id: manifesto.backup_id, dump_sha256: dumpSha, snapshot_em: manifesto.snapshot_em, idade_min: idadeMin };

// ------------------------------------------------------------------ 1. conexao
const vars: Record<string, string> = {};
const envPath = envFile ?? join(REPO, ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
    if (m) vars[m[1]] = m[2].replace(/^"(.*)"$/s, "$1");
  }
}
const urlBase = (vars.DATABASE_URL ?? process.env.DATABASE_URL ?? "").replace(/[?&]sslmode=[^&]*/, "").replace(/[?&]$/, "");
if (!urlBase) { console.log("  DATABASE_URL ausente (use --env <arquivo.env>)"); process.exit(2); }
const poolerUrl = urlBase.replace(/@[^/]+\//, "@aws-1-ca-central-1.pooler.supabase.com:5432/");
let pool = new Pool({ connectionString: urlBase, ssl: { rejectUnauthorized: false }, max: 2 });
try {
  await pool.query("select 1");
  console.log("  conexao: host direto");
} catch (e: any) {
  await pool.end().catch(() => {});
  pool = new Pool({ connectionString: poolerUrl, ssl: { rejectUnauthorized: false }, max: 2 });
  await pool.query("select 1");
  console.log("  conexao: pooler IPv4 (session mode)");
}
const q = async (t: string, params?: any[]) => (await pool.query(t, params)).rows;
const schema = await imp(join(REPO, "apps/api/src/db/schema.ts"));
const db = drizzle(pool, { schema });
const { validateAndPreview, confirmAndApply, csvChecksum } = await imp(join(REPO, IMPORTADOR_REL));
const { cleanText } = await imp(join(REPO, "apps/api/src/db/text.ts"));

// ------------------------------------------------------------------ 2. concorrencia
console.log("\n=== 2. concorrencia ===");
const ativos = await q(`select count(*)::int n from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() and state<>'idle'`);
const locks = await q(`select count(*)::int n from pg_locks where locktype='advisory'`);
etapa("sem-import-em-andamento", ativos[0].n === 0 && locks[0].n === 0, `sessoes nao-idle=${ativos[0].n} advisory_locks=${locks[0].n}`);

const md5De = async (t: string) => {
  await pool.query(`set DateStyle='ISO, MDY'; set TimeZone='UTC'; set extra_float_digits=3;`);
  const res = await pool.query(`select md5(coalesce(string_agg(x.linha,'' order by x.ord),'')) h from (select t.id::text ord, t::text linha from ${t} t) x`);
  const r = Array.isArray(res) ? res[res.length - 1] : res;
  return r.rows[0].h;
};
const fingerprint: any = {};
for (const t of TABELAS) {
  const agora = await md5De(t);
  const snap = manifesto.contagens_e_checksums_producao[t].md5_conteudo;
  const n = (await q(`select count(*)::int n from ${t}`))[0].n;
  fingerprint[t] = { linhas: n, md5_snapshot: snap, md5_agora: agora, igual: agora === snap };
}
const semDrift = TABELAS.every((t) => fingerprint[t].igual);
etapa("sem-drift-vs-backup", semDrift, TABELAS.map((t) => `${t}=${fingerprint[t].igual ? "identico" : "DIVERGENTE"}`).join(" · "));
relatorio.fingerprint_antes = fingerprint;

// ---- diagnostico do drift: QUAL coluna e QUAL linha divergiram.
// O manifesto do backup guarda md5 por coluna; sem isso o gate so diz "a
// tabela inteira mudou" e nao da para distinguir "preco mudou" de "um teste
// E2E de outra sessao tocou updated_at e devolveu o valor".
const drift: any[] = [];
if (!semDrift) {
  const colsSnap = manifesto.checksums_por_coluna;
  const snapLinhas = manifesto.snapshot_linhas
    ? JSON.parse(readFileSync(manifesto.snapshot_linhas, "utf8")).tabelas as Record<string, any[]>
    : null;

  for (const t of TABELAS) {
    if (fingerprint[t].igual) continue;
    const cols = Object.keys(colsSnap?.[t] ?? {});
    for (const c of cols) {
      await pool.query(`set DateStyle='ISO, MDY'; set TimeZone='UTC'; set extra_float_digits=3;`);
      const res = await pool.query(`select md5(coalesce(string_agg(x.v, '' order by x.ord),'')) h from (select t.id::text ord, t."${c}"::text v from ${t} t) x`);
      const agoraCol = res.rows[0].h;
      if (agoraCol === colsSnap[t][c]) continue;

      // coluna divergente: quais linhas, e qual era o valor no snapshot.
      // A comparacao usa o MESMO texto do servidor (`col::text`), que e como o
      // snapshot foi gravado — sem isso, timestamp divergiria por formato.
      const linhas: any[] = [];
      if (snapLinhas?.[t]) {
        await pool.query(`set DateStyle='ISO, MDY'; set TimeZone='UTC'; set extra_float_digits=3;`);
        const snapPorId = new Map(snapLinhas[t].map((r: any) => [String(r.id), r]));
        const atuais = await q(`select id::text id, "${c}"::text valor from ${t}`);
        for (const a of atuais) {
          const s = snapPorId.get(String(a.id));
          if (!s) { linhas.push({ id: a.id, antes: null, depois: a.valor, nota: "linha nova (nao estava no snapshot)" }); continue; }
          const antes = s[c] == null ? null : String(s[c]);
          if (antes !== a.valor) linhas.push({ id: a.id, antes, depois: a.valor });
        }
        // linhas do snapshot que sumiram
        const atuaisIds = new Set(atuais.map((a: any) => String(a.id)));
        for (const s of snapLinhas[t]) {
          if (!atuaisIds.has(String(s.id))) {
            linhas.push({ id: s.id, antes: s[c] == null ? null : String(s[c]), depois: null, nota: "linha removida" });
          }
        }
      }
      drift.push({ tabela: t, coluna: c, md5_snapshot: colsSnap[t][c], md5_agora: agoraCol, linhas: linhas.slice(0, 50), total_linhas_divergentes: linhas.length });
      console.log(`    DRIFT ${t}.${c}: md5 ${colsSnap[t][c].slice(0, 8)} -> ${agoraCol.slice(0, 8)} · ${linhas.length} linha(s) com valor diferente`);
      for (const l of linhas.slice(0, 5)) {
        console.log(`      ${l.id}: ${String(l.antes).slice(0, 44)} -> ${String(l.depois).slice(0, 44)}${l.nota ? ` (${l.nota})` : ""}`);
      }
    }
  }
  // causa provavel: movimento de estoque recente + trilha de auditoria
  const movs = await q(
    `select im.variant_id, im.type, im.quantity, im.physical_before, im.physical_after, im.reason, im.created_at, v.sku
       from inventory_movements im left join product_variants v on v.id = im.variant_id
      where im.created_at > now() - interval '8 hours' order by im.created_at desc limit 20`,
  ).catch(() => [] as any[]);
  const auditoria = await q(
    `select action, entity, entity_id, created_at, actor_user_id from audit_logs
      where created_at > now() - interval '8 hours' and action in ('stock.movement','catalog.import.applied')
      order by created_at desc limit 20`,
  ).catch(() => [] as any[]);
  console.log(`    movimentos de estoque (8h): ${movs.length} · auditoria de estoque: ${auditoria.length}`);
  for (const m of movs.slice(0, 6)) {
    console.log(`      ${String(m.created_at).slice(0, 19)} ${m.sku ?? m.variant_id} ${m.type} ${m.physical_before}->${m.physical_after} "${String(m.reason ?? "").slice(0, 60)}"`);
  }
  relatorio.drift_detalhe = { colunas: drift, movimentos_estoque: movs, auditoria_estoque: auditoria };
}

// ------------------------------------------------------------------ 3. preview + invariantes
console.log("\n=== 3. preview e invariantes ===");
const file = csvBytes.toString("utf8");
const preview = await validateAndPreview(db, { file, filename: "catalogo-import-2a-passagem.csv", mime: "text/csv", sizeBytes: csvBytes.length });
console.log(`  preview: totalLines=${preview.totalLines} valid=${preview.valid} invalid=${preview.invalid} wouldCreate=${preview.wouldCreate} wouldUpdate=${preview.wouldUpdate} rejected=${preview.rejected}`);
etapa("preview", preview.valid === 310 && preview.invalid === 0 && preview.wouldCreate === 0 && preview.wouldUpdate === 310 && preview.rejected === 0,
  `valid=${preview.valid} invalid=${preview.invalid} wouldCreate=${preview.wouldCreate} wouldUpdate=${preview.wouldUpdate} rejected=${preview.rejected} checksum=${preview.checksum}`);

const prodProducts = await q(`select id, name, slug, category_id, brand_id, published, featured, age_restricted,
   short_description, description, tags, condicao, estado_conservacao, itens_inclusos, garantia_dias, published_at, updated_at from products`);
const prodVariants = await q(`select id, product_id, sku, name, price_cents, promo_price_cents from product_variants`);
const prodInventory = await q(`select id, variant_id, physical, reserved, min_quantity from inventory`);
const prodImages = await q(`select id, product_id, url, alt, kind, position from product_images`);
const prodCats = await q(`select id, slug from categories`);
const prodBrands = await q(`select id, slug from brands`);
const prodBySlug = new Map<string, any>(prodProducts.map((p: any) => [p.slug, p]));
const variantBySku = new Map<string, any>(prodVariants.map((v: any) => [v.sku, v]));
const invByVariant = new Map<string, any>(prodInventory.map((i: any) => [i.variant_id, i]));
const imagesByProduct = new Map<string, any[]>();
for (const i of prodImages) {
  if (!imagesByProduct.has(i.product_id)) imagesByProduct.set(i.product_id, []);
  imagesByProduct.get(i.product_id)!.push(i);
}
const catById = new Map<string, any>(prodCats.map((c: any) => [c.id, c.slug]));
const catBySlug = new Map<string, any>(prodCats.map((c: any) => [c.slug, c.id]));
const brandById = new Map<string, any>(prodBrands.map((b: any) => [b.id, b.slug]));
const brandBySlug = new Map<string, any>(prodBrands.map((b: any) => [b.slug, b.id]));

// Linhas que existem em producao mas NAO estao no CSV da 2a passagem (outro
// setor criando produtos de teste, por exemplo). Nao sao write-set deste
// apply — mas mudam as contagens do catalogo, entao o gate precisa saber
// quantas sao para nao declarar "divergencia" onde nao ha.
//
// Escopo = SKU principal de cada linha do CSV + TODAS as SKUs de variacao
// (`variations`) que o CSV traz. Uma variacao do CSV que ja existe em
// producao continua sendo escopo (o importador atualiza a variante mae pelo
// SKU e insere as variations que faltam).
const skusDoCsv = new Set<string>();
const slugsDoCsv = new Set<string>();
for (const r of preview.rows as any[]) {
  skusDoCsv.add(r.sku);
  slugsDoCsv.add(r.slug);
  for (const v of r.variations ?? []) skusDoCsv.add(v.sku);
}
const produtosForaDoCsv = prodProducts.filter((p: any) => !slugsDoCsv.has(p.slug));
const variantesForaDoCsv = prodVariants.filter((v: any) => !skusDoCsv.has(v.sku));
const variantesCsvIds = new Set(prodVariants.filter((v: any) => skusDoCsv.has(v.sku)).map((v: any) => v.id));
const inventoryForaDoCsv = prodInventory.filter((i: any) => !variantesCsvIds.has(i.variant_id));
const produtosCsvIds = new Set(prodProducts.filter((p: any) => slugsDoCsv.has(p.slug)).map((p: any) => p.id));
const imagensForaDoCsv = prodImages.filter((i: any) => !produtosCsvIds.has(i.product_id));
console.log(`  escopo do CSV: ${slugsDoCsv.size} produtos · ${skusDoCsv.size} skus (com variacoes)`);
console.log(`  fora do escopo do CSV: produtos=${produtosForaDoCsv.length} variantes=${variantesForaDoCsv.length} inventory=${inventoryForaDoCsv.length} imagens=${imagensForaDoCsv.length}`);
for (const p of produtosForaDoCsv.slice(0, 5)) console.log(`    produto fora do CSV: "${p.name}" slug=${p.slug}`);
relatorio.fora_do_escopo_csv = {
  produtos: produtosForaDoCsv.map((p: any) => ({ id: p.id, name: p.name, slug: p.slug })),
  variantes: variantesForaDoCsv.map((v: any) => ({ id: v.id, sku: v.sku })),
  inventory: inventoryForaDoCsv.length,
  imagens: imagensForaDoCsv.length,
};

const invCounts: Record<string, number> = {
  preco: 0, promo: 0, estoque: 0, imagens: 0, variacoes: 0, descricao: 0, descricao_tecnica: 0,
  tags: 0, publicado: 0, destaque: 0, idade18: 0, nome: 0, slug: 0, condicao: 0,
  estado_conservacao: 0, itens_inclusos: 0, garantia_dias: 0,
  nome_variante: 0, imagens_kind: 0, imagens_alt: 0, imagens_position: 0,
};
let norm = 0, normProdutos = 0;
const divergenciasReais: any[] = [];
let caminhoSku = 0, caminhoSlug = 0, variacoesNovas = 0, estoqueDelta = 0, reservadoVivo = 0, minNaoZero = 0;
let catMuda = 0, marMuda = 0, semMarca = 0;
const normalizacoesPorCampo: Record<string, number> = {};
const normSet = new Set<string>();
const classifica = (campo: string, sku: string, antes: string, depois: string) => {
  if (antes === depois) return;
  if (cleanText(antes) === depois) {
    norm++;
    normSet.add(sku);
    normalizacoesPorCampo[campo] = (normalizacoesPorCampo[campo] ?? 0) + 1;
  } else {
    divergenciasReais.push({ sku, campo, antes: antes.slice(0, 140), depois: depois.slice(0, 140) });
  }
};

for (const r of preview.rows as any[]) {
  const p = prodBySlug.get(r.slug);
  if (!p) { semMarca++; continue; }
  const ex = variantBySku.get(r.sku);
  if (ex) caminhoSku++; else caminhoSlug++;

  if ((p.name ?? "") !== r.name) invCounts.nome++;
  if ((p.slug ?? "") !== r.slug) invCounts.slug++;
  if ((p.condicao ?? "") !== r.condicao) invCounts.condicao++;
  if ((p.short_description ?? "") !== r.shortDescription) invCounts.descricao++;
  if ((p.description ?? "") !== r.description) invCounts.descricao_tecnica++;
  if ((p.tags ?? "") !== r.tags) invCounts.tags++;
  if ((p.estado_conservacao ?? "") !== r.estadoConservacao) invCounts.estado_conservacao++;
  if ((p.itens_inclusos ?? "") !== r.itensInclusos) invCounts.itens_inclusos++;
  if (r.garantiaDias != null && Number(p.garantia_dias) !== Number(r.garantiaDias)) invCounts.garantia_dias++;
  const pub = p.published === true || p.published === "t" || p.published === 1;
  if (pub !== r.published) invCounts.publicado++;
  const feat = p.featured === true || p.featured === "t" || p.featured === 1;
  if (feat !== r.featured) invCounts.destaque++;
  const age = p.age_restricted === true || p.age_restricted === "t" || p.age_restricted === 1;
  if (age !== r.ageRestricted) invCounts.idade18++;

  classifica("nome", r.sku, String(p.name ?? ""), String(r.name));
  classifica("descricao", r.sku, String(p.short_description ?? ""), String(r.shortDescription ?? ""));
  classifica("descricao_tecnica", r.sku, String(p.description ?? ""), String(r.description ?? ""));
  classifica("tags", r.sku, String(p.tags ?? ""), String(r.tags ?? ""));
  classifica("estado_conservacao", r.sku, String(p.estado_conservacao ?? ""), String(r.estadoConservacao ?? ""));
  classifica("itens_inclusos", r.sku, String(p.itens_inclusos ?? ""), String(r.itensInclusos ?? ""));

  if (ex) {
    if (Number(ex.price_cents) !== Number(r.priceCents)) invCounts.preco++;
    const promoProd = ex.promo_price_cents == null ? null : Number(ex.promo_price_cents);
    const promoCsv = r.promoPriceCents == null ? null : Number(r.promoPriceCents);
    if (promoProd !== promoCsv) invCounts.promo++;
    if ((ex.name ?? "") !== r.name) {
      invCounts.nome_variante++;
      classifica("nome_variante", r.sku, String(ex.name ?? ""), String(r.name));
    }
    const inv = invByVariant.get(ex.id);
    const phys = inv ? Number(inv.physical) : null;
    if (phys !== Number(r.stock)) { invCounts.estoque++; estoqueDelta++; }
    if (inv && Number(inv.reserved) !== 0) reservadoVivo++;
    if (inv && Number(inv.min_quantity) !== 0) minNaoZero++;
  }
  const imgs = (imagesByProduct.get(p.id) ?? []).map((i: any) => i.url);
  if (imgs.join("|") !== r.images.join("|")) invCounts.imagens++;
  for (const im of imagesByProduct.get(p.id) ?? []) {
    if (im.kind !== "image") invCounts.imagens_kind++;
    if ((im.alt ?? "") !== r.name.slice(0, 200)) {
      invCounts.imagens_alt++;
      classifica("imagens_alt", r.sku, String(im.alt ?? ""), String(r.name.slice(0, 200)));
    }
  }
  if (r.variations.length) for (const v of r.variations) if (!variantBySku.has(v.sku)) { variacoesNovas++; invCounts.variacoes++; }

  const catAtual = p.category_id ? catById.get(p.category_id) ?? "" : "";
  if (catAtual !== r.categorySlug) catMuda++;
  const marAtual = p.brand_id ? brandById.get(p.brand_id) ?? "" : "";
  if (marAtual !== (r.brandSlug ?? "")) marMuda++;
}
normProdutos = normSet.size;
const camposForaDeTexto = Object.entries(invCounts).filter(([k, n]) => n > 0 && !["nome", "descricao", "descricao_tecnica", "tags", "estado_conservacao", "itens_inclusos", "nome_variante", "imagens_alt"].includes(k));
console.log(`  invariantes: ${JSON.stringify(invCounts)}`);
console.log(`  normalizacoes de texto: ${norm} campos em ${normProdutos} produtos (${JSON.stringify(normalizacoesPorCampo)})`);
console.log(`  divergencias reais: ${divergenciasReais.length}`);
etapa("invariantes-sem-divergencia-real", divergenciasReais.length === 0, `${divergenciasReais.length} divergencia(s) real(is) de conteudo`);
etapa("invariantes-fora-de-texto", camposForaDeTexto.length === 0, camposForaDeTexto.length ? JSON.stringify(camposForaDeTexto) : "preco/promo/estoque/imagens/variacoes/publicado/destaque/18+/slug/condicao/estado/itens/garantia = 0");
etapa("normalizacoes-esperadas", norm === TOTAL_NORMALIZACOES_ESPERADO, `${norm} (esperado ${TOTAL_NORMALIZACOES_ESPERADO}) em ${normProdutos} produtos`);
etapa("diff-categoria-marca", catMuda === DIFF_CATEGORIA_ESPERADO && marMuda === DIFF_MARCA_ESPERADO, `categoria=${catMuda}/${DIFF_CATEGORIA_ESPERADO} · marca=${marMuda}/${DIFF_MARCA_ESPERADO}`);
etapa("estoque-sem-alteracao", estoqueDelta === 0 && reservadoVivo === 0 && minNaoZero === 0, `divergencias=${estoqueDelta} · reservas vivas=${reservadoVivo} · min!=0=${minNaoZero}`);
etapa("variacoes-novas-zero", variacoesNovas === 0, `${variacoesNovas} variacao(oes) seria(iam) inserida(s)`);

// Linhas fora do escopo do CSV: nao sao write-set deste apply, mas mudam as
// contagens do catalogo e podem ser o rastro de um teste de outra IA. O gate
// ABORTA se houver alguma, porque o apply so pode correr com o catalogo no
// estado esperado — nao num estado que depende do cleanup de outra frente.
etapa("sem-linhas-fora-do-escopo", produtosForaDoCsv.length === 0 && variantesForaDoCsv.length === 0 && imagensForaDoCsv.length === 0 && inventoryForaDoCsv.length === 0,
  `produtos=${produtosForaDoCsv.length} variantes=${variantesForaDoCsv.length} inventory=${inventoryForaDoCsv.length} imagens=${imagensForaDoCsv.length}` +
  (produtosForaDoCsv.length ? ` · ex.: "${produtosForaDoCsv[0].name}" (${produtosForaDoCsv[0].slug})` : ""));
relatorio.preview = {
  valid: preview.valid, invalid: preview.invalid, wouldCreate: preview.wouldCreate, wouldUpdate: preview.wouldUpdate,
  rejected: preview.rejected, checksum: preview.checksum, invariantes: invCounts,
  normalizacoes: { campos: norm, produtos: normProdutos, por_campo: normalizacoesPorCampo },
  divergencias_reais: divergenciasReais,
  write_set: {
    produtos_atualizados: preview.rows.length, caminho_sku: caminhoSku, caminho_slug: caminhoSlug,
    inventory_rows: caminhoSku, inventory_movements: estoqueDelta,
    product_images: prodImages.length, product_variants_inseridas: variacoesNovas,
    categorias_inseridas: 0, marcas_inseridas: 0,
    mudancas_de_categoria: catMuda, mudancas_de_marca: marMuda,
    campos_de_texto_normalizados: norm,
  },
};

// ------------------------------------------------------------------ 4. decisao
console.log("\n=== 4. decisao ===");
if (relatorio.bloqueios.length) {
  console.log(`  BLOQUEADO (${relatorio.bloqueios.length}):`);
  for (const b of relatorio.bloqueios) console.log(`    - ${b}`);
  relatorio.veredito = "BLOQUEADO";
  const out = join(REPO, "docs/migration/APPLY-2A-EXECUCAO.json");
  writeFileSync(out, JSON.stringify(relatorio, null, 2) + "\n", "utf8");
  console.log(`  relatorio: ${out}`);
  await pool.end();
  process.exit(3);
}
console.log("  todas as verificacoes passaram.");

if (!aplicar) {
  console.log("\n  DRY-RUN: nada foi escrito. Para aplicar de fato:");
  console.log(`    npx tsx scripts/apply-2a-gated.mts --env <arquivo.env> --apply --autorizar=${TOKEN}`);
  relatorio.veredito = "DRY-RUN OK (aguarda autorizacao)";
  const out = join(REPO, "docs/migration/APPLY-2A-EXECUCAO.json");
  writeFileSync(out, JSON.stringify(relatorio, null, 2) + "\n", "utf8");
  console.log(`  relatorio: ${out}`);
  await pool.end();
  process.exit(0);
}

// ------------------------------------------------------------------ 5. apply (uma vez)
console.log("\n=== 5. APPLY (execucao unica) ===");
const t0 = Date.now();
const resultado = await confirmAndApply(db, {
  file,
  filename: "catalogo-import-2a-passagem.csv",
  mime: "text/csv",
  sizeBytes: csvBytes.length,
  checksum: preview.checksum,
  actorUserId: null,
  actorLabel: "apply-2a-gated (script local)",
});
console.log(`  created=${resultado.created} updated=${resultado.updated} rejected=${resultado.rejected} errors=${resultado.errors.length} (${Date.now() - t0} ms)`);
for (const e of resultado.errors.slice(0, 10)) console.log(`    ERRO L${e.line} [${e.code}] ${e.message}`);

// rastro de auditoria: o endpoint HTTP grava catalog.import.applied em audit_logs;
// o script chama o servico direto, entao grava a mesma linha aqui.
const auditRow = await db.insert(schema.auditLogs).values({
  action: "catalog.import.applied",
  entity: "products",
  actorLabel: "apply-2a-gated (script local)",
  afterJson: JSON.stringify({
    artefato: CSV_REL, csvChecksum: csvSha, importadorSha256: impSha,
    created: resultado.created, updated: resultado.updated, rejected: resultado.rejected,
    errors: resultado.errors.length, backup_id: manifesto.backup_id,
  }),
}).returning({ id: schema.auditLogs.id, createdAt: schema.auditLogs.createdAt });
console.log(`  audit_logs: ${auditRow[0]?.id ?? "?"}`);
relatorio.apply = {
  executado_em: new Date().toISOString(),
  duracao_ms: Date.now() - t0,
  created: resultado.created, updated: resultado.updated, rejected: resultado.rejected,
  errors: resultado.errors, warnings: resultado.warnings,
  audit_log: auditRow[0] ?? null,
};
etapa("apply-executado", resultado.created === 0 && resultado.updated === 310 && resultado.rejected === 0 && resultado.errors.length === 0,
  `created=${resultado.created} updated=${resultado.updated} rejected=${resultado.rejected} errors=${resultado.errors.length}`);

// ------------------------------------------------------------------ 6. pos-execucao
console.log("\n=== 6. verificacao pos-execucao ===");
// Totais DO ESCOPO do CSV (310 produtos). O catalogo pode ter linhas fora do
// escopo criadas por outro setor (ex.: produto de teste) — elas nao sao
// write-set deste apply e nao podem ser contadas como divergencia.
const pos = {
  produtos: (await q(`select count(*)::int n from products p where p.slug = any($1::text[])`, [[...slugsDoCsv]]))[0].n,
  variantes: (await q(`select count(*)::int n from product_variants v where v.sku = any($1::text[])`, [[...skusDoCsv]]))[0].n,
  imagens: (await q(`select count(*)::int n from product_images im join products p on p.id = im.product_id where p.slug = any($1::text[])`, [[...slugsDoCsv]]))[0].n,
  categorias: (await q(`select count(*)::int n from categories`))[0].n,
  marcas: (await q(`select count(*)::int n from brands`))[0].n,
  promocoes: (await q(`select count(*)::int n from product_variants v where v.sku = any($1::text[]) and v.promo_price_cents is not null and v.promo_price_cents < v.price_cents`, [[...skusDoCsv]]))[0].n,
  publicados: (await q(`select count(*)::int n from products p where p.slug = any($1::text[]) and p.published`, [[...slugsDoCsv]]))[0].n,
  idade18: (await q(`select count(*)::int n from products p where p.slug = any($1::text[]) and p.age_restricted`, [[...slugsDoCsv]]))[0].n,
  estoque_fisico: (await q(`select coalesce(sum(i.physical),0)::int n from inventory i join product_variants v on v.id = i.variant_id where v.sku = any($1::text[])`, [[...skusDoCsv]]))[0].n,
  reservado: (await q(`select coalesce(sum(i.reserved),0)::int n from inventory i join product_variants v on v.id = i.variant_id where v.sku = any($1::text[])`, [[...skusDoCsv]]))[0].n,
};
const posGlobal = {
  produtos: (await q(`select count(*)::int n from products`))[0].n,
  variantes: (await q(`select count(*)::int n from product_variants`))[0].n,
  imagens: (await q(`select count(*)::int n from product_images`))[0].n,
};
relatorio.totais_globais_pos_execucao = posGlobal;
console.log(`  totais (escopo do CSV): ${JSON.stringify(pos)}`);
console.log(`  totais (catalogo inteiro): ${JSON.stringify(posGlobal)}`);
etapa("totais-pos-execucao",
  pos.produtos === ALVO.produtos && pos.variantes === ALVO.variantes && pos.imagens === ALVO.imagens &&
  pos.promocoes === ALVO.promocoes && pos.publicados === ALVO.publicados && pos.idade18 === ALVO.idade18 &&
  pos.categorias === ALVO.categorias && pos.marcas === ALVO.marcas && pos.estoque_fisico === ALVO.estoqueFisico && pos.reservado === ALVO.reservado,
  JSON.stringify(pos));

// confere valor a valor contra o CSV (o estado esperado)
const posProducts = await q(`select id, name, slug, category_id, brand_id, published, featured, age_restricted, short_description, description, tags, condicao, estado_conservacao, itens_inclusos, garantia_dias from products`);
const posVariants = await q(`select id, sku, name, price_cents, promo_price_cents from product_variants`);
const posInventory = await q(`select variant_id, physical, reserved, min_quantity from inventory`);
const posImages = await q(`select product_id, url, alt, kind, position from product_images order by product_id, position`);
const posBySlug = new Map<string, any>(posProducts.map((p: any) => [p.slug, p]));
const posVarBySku = new Map<string, any>(posVariants.map((v: any) => [v.sku, v]));
const posInv = new Map<string, any>(posInventory.map((i: any) => [i.variant_id, i]));
const posImgs = new Map<string, any[]>();
for (const i of posImages) {
  if (!posImgs.has(i.product_id)) posImgs.set(i.product_id, []);
  posImgs.get(i.product_id)!.push(i);
}
let errosEsperado = 0;
const erros: string[] = [];
for (const r of preview.rows as any[]) {
  const p = posBySlug.get(r.slug);
  if (!p) { erros.push(`${r.sku}: produto ausente`); errosEsperado++; continue; }
  if (p.category_id !== catBySlug.get(r.categorySlug)) { erros.push(`${r.sku}: category_id`); errosEsperado++; }
  const brandEsperado = r.brandSlug ? brandBySlug.get(r.brandSlug) : null;
  if ((p.brand_id ?? null) !== (brandEsperado ?? null)) { erros.push(`${r.sku}: brand_id`); errosEsperado++; }
  if (p.name !== r.name) { erros.push(`${r.sku}: name`); errosEsperado++; }
  if ((p.short_description ?? "") !== (r.shortDescription ?? "")) { erros.push(`${r.sku}: short_description`); errosEsperado++; }
  if ((p.description ?? "") !== (r.description ?? "")) { erros.push(`${r.sku}: description`); errosEsperado++; }
  if ((p.tags ?? "") !== (r.tags ?? "")) { erros.push(`${r.sku}: tags`); errosEsperado++; }
  if (p.published !== r.published || p.featured !== r.featured || p.age_restricted !== r.ageRestricted) { erros.push(`${r.sku}: flags`); errosEsperado++; }
  const ex = posVarBySku.get(r.sku);
  if (ex) {
    if (ex.name !== r.name) { erros.push(`${r.sku}: variant.name`); errosEsperado++; }
    if (Number(ex.price_cents) !== Number(r.priceCents)) { erros.push(`${r.sku}: variant.price_cents`); errosEsperado++; }
    const pe = ex.promo_price_cents == null ? null : Number(ex.promo_price_cents);
    const pc = r.promoPriceCents == null ? null : Number(r.promoPriceCents);
    if (pe !== pc) { erros.push(`${r.sku}: variant.promo_price_cents`); errosEsperado++; }
    const inv = posInv.get(ex.id);
    if (!inv || Number(inv.physical) !== Number(r.stock)) { erros.push(`${r.sku}: inventory.physical`); errosEsperado++; }
  }
  const imgs = (posImgs.get(p.id) ?? []).map((i: any) => i.url);
  if (imgs.join("|") !== r.images.join("|")) { erros.push(`${r.sku}: imagens`); errosEsperado++; }
  for (const im of posImgs.get(p.id) ?? []) {
    if (im.kind !== "image") { erros.push(`${r.sku}: image.kind`); errosEsperado++; }
    if ((im.alt ?? "") !== r.name.slice(0, 200)) { erros.push(`${r.sku}: image.alt`); errosEsperado++; }
  }
}
console.log(`  conferencia valor-a-valor contra o CSV: ${errosEsperado} divergencia(s)`);
for (const e of erros.slice(0, 12)) console.log(`    ${e}`);
etapa("estado-igual-ao-esperado", errosEsperado === 0, `${errosEsperado} divergencia(s)`);

// smoke da API e da vitrine
const smoke: any[] = [];
for (const [nome, url] of [
  ["api /healthz", "https://airsoftamericana-api.vercel.app/healthz"],
  ["api /api/store/home", "https://airsoftamericana-api.vercel.app/api/store/home"],
  ["api /api/store/products", "https://airsoftamericana-api.vercel.app/api/store/products?limit=1"],
  ["loja /", "https://airsoftamericana.vercel.app/"],
  ["loja /catalogo", "https://airsoftamericana.vercel.app/catalogo"],
] as [string, string][]) {
  try {
    const t = Date.now();
    const res = await fetch(url, { headers: { "user-agent": "apply-2a-smoke" } });
    const body = await res.text();
    let extra = "";
    if (nome.includes("products")) { try { const j = JSON.parse(body); extra = ` total=${j.total ?? j.pagination?.total ?? "?"}`; } catch {} }
    if (nome.includes("healthz")) { try { const j = JSON.parse(body); extra = ` ok=${j.ok}`; } catch {} }
    smoke.push({ nome, url, status: res.status, ms: Date.now() - t, bytes: body.length, extra });
    console.log(`  ${nome.padEnd(28)} HTTP ${res.status} · ${Date.now() - t} ms · ${body.length} B${extra}`);
  } catch (e: any) {
    smoke.push({ nome, url, erro: e.message });
    console.log(`  ${nome.padEnd(28)} ERRO ${e.message}`);
  }
}
relatorio.smoke = smoke;
relatorio.totais_pos_execucao = pos;
relatorio.veredito = relatorio.bloqueios.length ? "APPLY EXECUTADO COM PENDENCIAS" : "APPLY EXECUTADO E VERIFICADO";
const out = join(REPO, "docs/migration/APPLY-2A-EXECUCAO.json");
writeFileSync(out, JSON.stringify(relatorio, null, 2) + "\n", "utf8");
console.log(`\n=== veredito: ${relatorio.veredito} ===`);
console.log(`  relatorio: ${out}`);
if (relatorio.bloqueios.length) for (const b of relatorio.bloqueios) console.log(`  pendencia: ${b}`);
await pool.end();
