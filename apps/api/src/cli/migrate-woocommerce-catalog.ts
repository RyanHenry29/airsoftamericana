// language: TS, file: apps/api/src/cli/migrate-woocommerce-catalog.ts, target: tsx (apps/api)
/**
 * Migração do catálogo público WooCommerce (airsoftamericana.com.br) para o
 * importador próprio: baixa produtos/categorias da Store API pública, gera o
 * CSV no nosso formato e roda a prévia (validateAndPreview). Com --apply,
 * confirma a importação. Uso (de apps/api, com a API parada — lock PGlite):
 *   npm run catalog:migrate-woo [-- --apply]
 *
 * Guarda de ambiente: recusa DATABASE_URL (produção é decisão separada e
 * explícita); o alvo padrão é o PGlite local de desenvolvimento.
 * Limites conhecidos (documentados no relatório da migração):
 *  - imagens continuam apontando para o domínio antigo (CAT-04 = rehost depois);
 *  - estoque público é binário (em estoque = 1 un.) — conferir pós-importação;
 *  - condição (novo/usado/seminovo) é heurística por texto; garantia idem;
 *  - categorias entram planas (hierarquia do Woo ignorada nesta passada).
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getDb, schema, closeDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { validateAndPreview, confirmAndApply } from "../services/catalog-import.js";
import { eq } from "drizzle-orm";

const BASE = "https://airsoftamericana.com.br";
const APPLY = process.argv.includes("--apply");
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const OUT = path.join(REPO_ROOT, "docs/importacao/catalogo-woocommerce-2026-12-10.csv");

if ((process.env.DATABASE_URL ?? "").trim()) {
  console.error("RECUSADO: DATABASE_URL definida — este script só roda no PGlite local (DATABASE_URL vazia).");
  process.exit(1);
}

interface WooImage { src?: string }
interface WooCategoryRef { id: number; name: string; slug: string }
interface WooPrices { price?: string; regular_price?: string; sale_price?: string; price_range?: { min_price?: string; max_price?: string } | null }
interface WooVariation {
  id: number;
  sku?: string;
  prices?: WooPrices;
  is_in_stock?: boolean;
  stock_quantity?: number | null;
  images?: WooImage[];
  attributes?: Array<{ name: string; value: string }>;
  description?: string;
}
interface WooProduct {
  id: number;
  name: string;
  slug: string;
  type?: string;
  sku?: string;
  prices?: WooPrices;
  on_sale?: boolean;
  is_in_stock?: boolean;
  stock_quantity?: number | null;
  images?: WooImage[];
  categories?: WooCategoryRef[];
  short_description?: string;
  description?: string;
}
interface WooCategory { id: number; name: string; slug: string; parent?: number }

async function fetchJson<T>(url: string): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
      return (await res.json()) as T;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function fetchAll<T>(makeUrl: (page: number) => string): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= 60; page++) {
    const items = await fetchJson<T[]>(makeUrl(page));
    out.push(...items);
    if (items.length < 100) break;
  }
  return out;
}

function stripHtml(raw: string | undefined): string {
  if (!raw) return "";
  let s = raw
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/p>|<\/li>|<\/div>|<\/h\d>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  s = s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'");
  return s.replace(/\s+/g, " ").trim();
}

function minorToReais(minor: string | undefined | null): string {
  const n = Number(minor ?? 0);
  return Number.isFinite(n) ? (n / 100).toFixed(2) : "0.00";
}

function condicaoHeuristica(texto: string): string {
  const t = texto.toLowerCase();
  if (/semi[\s-]?nov[oa]/.test(t)) return "seminovo";
  if (/\busad[oa]s?\b|2[ªa] mão|segunda mão/.test(t)) return "usado";
  return "novo";
}

function garantiaDias(texto: string): string {
  const m = texto.match(/garantia[^.]{0,40}?(\d+)\s*(meses|anos|dias)/i);
  if (!m) return "";
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return "";
  return String(m[2]!.toLowerCase() === "meses" ? n * 30 : m[2]!.toLowerCase() === "anos" ? n * 365 : n);
}

const ARMAS_RE = /rifle|pistola|escopeta|carabina|revolver|airsofts|armas/i;

/** Slug do Woo pode vir URL-encoded/não-ASCII (ex.: grego %-encoded) — normaliza para [a-z0-9-]. */
function sanitizeSlug(raw: string, fallbackId: number): string {
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  const slug = decoded
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  return slug || `produto-${fallbackId}`;
}

function csvCell(v: string): string {
  // O parser do importador aceita `;` E `,` como delimitador: quotar os dois.
  return /[";,\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

async function main() {
  const db = await getDb();
  await migrate(db);

  console.log("Baixando categorias do WooCommerce…");
  const wooCategories = await fetchAll<WooCategory>(
    (p) => `${BASE}/wp-json/wc/store/v1/products/categories?per_page=100&page=${p}`,
  );
  console.log(`Categorias recebidas: ${wooCategories.length}`);

  let categoriesCreated = 0;
  for (const cat of wooCategories) {
    const [exists] = await db
      .select({ id: schema.categories.id })
      .from(schema.categories)
      .where(eq(schema.categories.slug, cat.slug))
      .limit(1);
    if (exists) continue;
    await db.insert(schema.categories).values({
      name: stripHtml(cat.name),
      slug: cat.slug,
      ageRestricted: ARMAS_RE.test(`${cat.name} ${cat.slug}`),
      active: true,
      position: 0,
    } as never);
    categoriesCreated++;
  }
  console.log(`Categorias criadas localmente: ${categoriesCreated}`);

  console.log("Baixando produtos do WooCommerce…");
  const products = await fetchAll<WooProduct>(
    (p) => `${BASE}/wp-json/wc/store/v1/products?per_page=100&page=${p}`,
  );
  console.log(`Produtos recebidos: ${products.length}`);

  // Produto sem categoria ganha a triagem "geral" (recategorizar depois no painel).
  if (products.some((p) => !p.categories?.length)) {
    const [geral] = await db
      .select({ id: schema.categories.id })
      .from(schema.categories)
      .where(eq(schema.categories.slug, "geral"))
      .limit(1);
    if (!geral) {
      await db.insert(schema.categories).values({
        name: "Geral",
        slug: "geral",
        ageRestricted: false,
        active: true,
        position: 0,
      } as never);
      console.log("Categoria de triagem 'geral' criada.");
    }
  }

  const stats = { variable: 0, variations: 0, noCategory: 0, noImage: 0, outOfStock: 0, condicao: { novo: 0, usado: 0, seminovo: 0 } as Record<string, number> };
  const headers = ["slug", "nome", "sku", "preco", "preco_promocional", "estoque", "category_slug", "brand_slug", "condicao", "garantia_dias", "publicado", "exige_18plus", "descricao", "descricao_tecnica", "imagens", "variacoes"];

  const lines: string[] = [headers.join(";")];
  for (const p of products) {
    const category = p.categories?.[0];
    if (!category) stats.noCategory++;
    const images = (p.images ?? []).map((i) => i.src ?? "").filter(Boolean);
    if (images.length === 0) stats.noImage++;
    if (!p.is_in_stock) stats.outOfStock++;

    const shortDesc = stripHtml(p.short_description);
    const longDesc = stripHtml(p.description);
    const condicao = condicaoHeuristica(`${p.name} ${shortDesc} ${longDesc}`);
    stats.condicao[condicao] = (stats.condicao[condicao] ?? 0) + 1;

    let preco = minorToReais(p.prices?.regular_price ?? p.prices?.price);
    let promo = "";
    const saleMinor = p.prices?.sale_price;
    const regularMinor = p.prices?.regular_price;
    if (p.on_sale && saleMinor && regularMinor && Number(saleMinor) < Number(regularMinor)) {
      promo = minorToReais(saleMinor);
    }

    let variacoesJson = "";
    if (p.type === "variable") {
      stats.variable++;
      try {
        const vars = await fetchAll<WooVariation>(
          (pg) => `${BASE}/wp-json/wc/store/v1/products/${p.id}/variations?per_page=100&page=${pg}`,
        );
        stats.variations += vars.length;
        if (vars.length > 0) {
          variacoesJson = JSON.stringify(
            vars.map((v) => ({
              nome: (v.attributes ?? []).map((a) => a.value).join(" / "),
              sku: (v.sku ?? "").trim() || `WOO-${p.id}-${v.id}`,
              preco: minorToReais(v.prices?.regular_price ?? v.prices?.price),
              estoque: v.is_in_stock ? 1 : 0,
              ...(v.images?.[0]?.src ? { imagem: v.images[0].src } : {}),
            })),
          );
          const minPrice = vars
            .map((v) => Number(v.prices?.regular_price ?? v.prices?.price ?? 0))
            .filter((n) => n > 0)
            .sort((a, b) => a - b)[0];
          if (minPrice) preco = (minPrice / 100).toFixed(2);
        }
      } catch (err) {
        console.warn(`Variações do produto ${p.id} falharam (${err instanceof Error ? err.message : err}) — importando como simples.`);
      }
    }

    const row = [
      sanitizeSlug(p.slug, p.id),
      stripHtml(p.name),
      (p.sku ?? "").trim() || `WOO-${p.id}`,
      preco,
      promo,
      String(p.is_in_stock ? 1 : 0),
      category ? sanitizeSlug(category.slug, category.id) : "geral",
      "",
      condicao,
      garantiaDias(`${shortDesc} ${longDesc}`),
      "1",
      ARMAS_RE.test(`${category?.name ?? ""} ${category?.slug ?? ""} ${p.name}`) ? "1" : "0",
      shortDesc,
      longDesc,
      images.join(" | "),
      variacoesJson,
    ];
    lines.push(row.map(csvCell).join(";"));
  }

  const csv = lines.join("\n") + "\n";
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, csv, "utf8");
  console.log(`CSV escrito: ${OUT} (${lines.length - 1} linhas)`);

  const preview = await validateAndPreview(db, {
    file: csv,
    filename: "catalogo-woocommerce-2026-12-10.csv",
    mime: "text/csv",
    sizeBytes: Buffer.byteLength(csv, "utf8"),
  });
  console.log(`PRÉVIA valid=${preview.valid} invalid=${preview.invalid} create=${preview.wouldCreate} update=${preview.wouldUpdate}`);
  for (const e of preview.errors.slice(0, 20)) {
    console.log(`  ERRO linha ${e.line} [${e.code}] ${e.message}${e.value ? ` valor=${String(e.value).slice(0, 80)}` : ""}`);
  }
  for (const w of preview.warnings.slice(0, 10)) console.log(`  AVISO ${w}`);

  let applyResult: unknown = null;
  if (APPLY) {
    if (preview.invalid > 0) {
      console.error(`APPLY ABORTADO: prévia com ${preview.invalid} linhas inválidas — corrija o CSV antes de aplicar.`);
      process.exitCode = 2;
    } else {
      const [adminUser] = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.role, "superadmin"))
        .limit(1);
      applyResult = await confirmAndApply(db, {
        file: csv,
        filename: "catalogo-woocommerce-2026-12-10.csv",
        mime: "text/csv",
        sizeBytes: Buffer.byteLength(csv, "utf8"),
        checksum: preview.checksum,
        actorUserId: adminUser?.id ?? null,
        actorLabel: "migracao-woocommerce",
      });
      console.log("APPLY OK", JSON.stringify(applyResult).slice(0, 400));
    }
  }

  console.log("RESULT_JSON=" + JSON.stringify({
    apply: APPLY,
    fetchedProducts: products.length,
    fetchedCategories: wooCategories.length,
    categoriesCreated,
    preview: { valid: preview.valid, invalid: preview.invalid, wouldCreate: preview.wouldCreate, wouldUpdate: preview.wouldUpdate },
    stats,
    errorsSample: preview.errors.slice(0, 20),
    applied: Boolean(applyResult),
  }));
  await closeDb();
}

main().catch(async (err) => {
  console.error("FALHOU:", err);
  try { await closeDb(); } catch { /* ignore */ }
  process.exit(1);
});
