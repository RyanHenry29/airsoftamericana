// language: TS, file: apps/api/src/services/catalog-import.ts, target: Node/Fastify
// Importação CSV de catálogo (FASE 3B): preview/validação sem aplicar + aplicar transacional.
// Sem dados de concorrente; DEMO deve ser identificado pelo operador/nome. Sem sobrescrita silenciosa.

import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";
import { cleanText } from "../db/text.js";

export const CSV_MAX_BYTES = 2 * 1024 * 1024; // 2 MiB
export const CSV_ALLOWED_EXT = new Set([".csv", ".txt"]);
export const CSV_ALLOWED_MIME = new Set([
  "text/csv",
  "text/plain",
  "application/csv",
  "application/vnd.ms-excel",
  "",
]);

const CONDICOES = new Set(["novo", "usado", "seminovo"]);

export type CsvRowError = {
  line: number;
  field?: string;
  code: string;
  message: string;
  value?: string;
};

export type CsvVariation = {
  /** SKU próprio da variação (único no arquivo). */
  sku: string;
  name: string;
  /** Atributos do legado, ex.: { "pa_cor": "marpat" }. */
  attributes: Record<string, string>;
  /** Preço de tabela, em centavos. */
  priceCents: number;
  /** Preço cobrado quando difere do de tabela. */
  promoPriceCents: number | null;
  stock: number;
  /** Peso em gramas (0 = não informado; CAT-02 bloqueia a vitrine sem peso). */
  weightGrams: number;
  imageUrl: string | null;
};

export type CsvPreviewRow = {
  line: number;
  action: "create" | "update" | "error" | "skip";
  sku: string;
  slug: string;
  name: string;
  categorySlug: string;
  brandSlug?: string;
  condicao: string;
  priceCents: number;
  promoPriceCents: number | null;
  stock: number;
  stockMin: number;
  /** Peso da variante principal em gramas (0 = não informado). */
  weightGrams: number;
  published: boolean;
  featured: boolean;
  ageRestricted: boolean;
  shortDescription: string;
  description: string;
  technicalDescription: string;
  tags: string;
  estadoConservacao: string;
  itensInclusos: string;
  garantiaDias: number | null;
  images: string[];
  variations: CsvVariation[];
  /** Colunas presentes no arquivo — campo ausente = valor anterior preservado no update. */
  present: string[];
  errors: CsvRowError[];
  warnings: string[];
  /**
   * Valores atuais quando o SKU já existe — a prévia mostra antes → depois
   * para o operador conferir o que a importação muda. Ausente em create,
   * em erro e quando o vínculo é só por slug (produto com matriz de
   * variações, cuja variante principal não tem o SKU pai).
   */
  before?: { priceCents: number; stock: number } | null;
};

export type CsvPreview = {
  checksum: string;
  header: string[];
  totalLines: number;
  valid: number;
  invalid: number;
  wouldCreate: number;
  wouldUpdate: number;
  rejected: number;
  errors: CsvRowError[];
  warnings: string[];
  rows: CsvPreviewRow[];
};

export type CsvApplyResult = {
  checksum: string;
  created: number;
  updated: number;
  rejected: number;
  errors: CsvRowError[];
  warnings: string[];
};

function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

export function csvChecksum(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/** Neutraliza CSV/formula injection em campos textuais armazenados. */
export function neutralizeCsvFormula(value: string): { value: string; changed: boolean } {
  if (!value) return { value, changed: false };
  const first = value[0];
  if (first === "=" || first === "+" || first === "-" || first === "@" || first === "\t" || first === "\r") {
    return { value: "'" + value, changed: true };
  }
  return { value, changed: false };
}

function parseCsvLine(line: string): string[] {
  // Parser simples com suporte a aspas duplas (RFC4180 básico)
  const out: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQ = false;
      } else cur += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ";" || ch === ",") {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const KNOWN_HEADERS = new Set([
  "slug",
  "nome",
  "name",
  "sku",
  "preco",
  "price",
  "preco_cents",
  "price_cents",
  "preco_promocional",
  "promo",
  "promo_cents",
  // Export WooCommerce (loja antiga): "Regular price" / "Sale price" / "Categories"
  "regular_price",
  "sale_price",
  "categories",
  "category",
  "categoria",
  "categorias",
  "type",
  "estoque",
  "stock",
  "peso_g",
  "weight_grams",
  "weight",
  "estoque_minimo",
  "stock_min",
  "category_slug",
  "categoria_slug",
  "categoryslug",
  "brand_slug",
  "marca_slug",
  "brandslug",
  "condicao",
  "condition",
  "estado_conservacao",
  "conservacao",
  "itens_inclusos",
  "acessorios",
  "garantia_dias",
  "garantia",
  "publicado",
  "published",
  "destaque",
  "featured",
  "descricao",
  "description",
  "descricao_tecnica",
  "technical_description",
  "tags",
  "imagens",
  "imagem",
  "images",
  "variacoes",
  "variations",
  "exige_18plus",
  "exige18plus",
]);

function normHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "_");
}

function isHeaderLine(fields: string[]): boolean {
  const n = fields.map(normHeader);
  const known = n.filter((h) => KNOWN_HEADERS.has(h));
  return known.length >= 2 || (n.includes("sku") && (n.includes("slug") || n.includes("nome") || n.includes("name")));
}

function mapRow(header: string[], fields: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < header.length; i++) out[header[i]!] = (fields[i] ?? "").trim();
  // fallback posicional legado: slug;nome;sku;preco;categorySlug
  if (header.length === 0 && fields.length >= 5) {
    out.slug = fields[0] ?? "";
    out.nome = fields[1] ?? "";
    out.sku = fields[2] ?? "";
    out.preco = fields[3] ?? "";
    out.category_slug = fields[4] ?? "";
  }
  return out;
}

function get(row: Record<string, string>, ...keys: string[]): string {
  for (const k of keys) {
    const v = row[k];
    if (v != null && v !== "") return v;
  }
  return "";
}

function parseMoneyCents(raw: string): number | null {
  if (!raw) return null;
  let s = raw.replace(/[R$\s]/g, "").trim();
  if (!s) return null;
  const hasComma = s.includes(",");
  const hasDot = s.includes(".");
  if (hasComma && hasDot) {
    // 1.299,90 (BR) ou 1,299.90 (US) — último separador é decimal
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (hasComma) {
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (hasDot) {
    // "99.90" decimal ou "1.299" milhar? se 1 ponto e 2-3 dígitos após, tratar como decimal
    const parts = s.split(".");
    if (parts.length === 2 && parts[1]!.length > 0 && parts[1]!.length <= 2) {
      // decimal (ex: 99.90)
    } else {
      s = s.replace(/\./g, "");
    }
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

function parseIntSafe(raw: string): number | null {
  if (!raw) return null;
  const n = Number(raw.replace(/[^\d-]/g, ""));
  if (!Number.isFinite(n)) return null;
  return Math.trunc(n);
}

function parseBool(raw: string, def = false): boolean {
  if (!raw) return def;
  const v = raw.trim().toLowerCase();
  if (["1", "true", "sim", "yes", "y", "s", "publicado"].includes(v)) return true;
  if (["0", "false", "nao", "não", "no", "n", "rascunho"].includes(v)) return false;
  return def;
}

const MAX_IMAGES_PER_PRODUCT = 20;

/**
 * URL de imagem aceita: absoluta http/https ou relativa à raiz da própria
 * loja (`/produtos-migrados/...`, `/produtos/...` — mesmo formato gravado
 * pelo rehost e pelo seed). Protocol-relative (`//host/...`) e esquemas
 * (`javascript:` etc.) são recusados.
 */
function isValidImageUrl(u: string): boolean {
  return /^https?:\/\/[^\s]+$/i.test(u) || /^\/(?!\/)[^\s"'<>]+$/.test(u);
}

/** Coluna `imagens`: URLs separadas por ` | ` (nosso) ou `, ` (export WooCommerce). Dedupe, teto de 20. */
function parseImages(raw: string): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(/[|,]/)) {
    const u = part.trim();
    if (!u) continue;
    if (!isValidImageUrl(u)) continue;
    if (out.includes(u)) continue;
    out.push(u);
    if (out.length >= MAX_IMAGES_PER_PRODUCT) break;
  }
  return out;
}

type ParsedVariations = { ok: true; items: CsvVariation[] } | { ok: false; message: string };

/**
 * Coluna `variacoes`: JSON com a matriz de variações do produto.
 * Preços em reais (o importador converte para centavos, como no resto do CSV).
 */
function parseVariations(raw: string): ParsedVariations {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, message: "JSON de variações inválido." };
  }
  if (!Array.isArray(parsed)) return { ok: false, message: "JSON de variações deve ser uma lista." };
  const items: CsvVariation[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") return { ok: false, message: "Item de variação inválido (esperado objeto)." };
    const e = entry as Record<string, unknown>;
    const variationName = cleanText(String(e.nome ?? e.name ?? "").trim());
    const priceRaw = e.preco != null ? String(e.preco) : e.regular_price != null ? String(e.regular_price) : e.price_cents != null ? String((Number(e.price_cents) / 100).toFixed(2)) : "";
    const priceCents = parseMoneyCents(priceRaw);
    if (priceCents == null) return { ok: false, message: "Variação com preço inválido ou ausente." };
    if (priceCents < 0) return { ok: false, message: "Variação com preço negativo." };
    const promoRaw = e.preco_promocional != null && e.preco_promocional !== "" ? String(e.preco_promocional) : e.sale_price != null && e.sale_price !== "" ? String(e.sale_price) : e.promo_price_cents != null ? String((Number(e.promo_price_cents) / 100).toFixed(2)) : "";
    const promoPriceCents = promoRaw ? parseMoneyCents(promoRaw) : null;
    if (promoRaw && promoPriceCents == null) return { ok: false, message: "Variação com preço promocional inválido." };
    if (promoPriceCents != null && promoPriceCents < 0) return { ok: false, message: "Variação com preço promocional negativo." };
    const stockRaw = e.estoque != null ? String(e.estoque) : e.stock != null ? String(e.stock) : "0";
    const stock = parseIntSafe(stockRaw);
    if (stock == null || stock < 0) return { ok: false, message: "Variação com estoque inválido." };
    const weightRaw = e.peso_g != null ? String(e.peso_g) : e.peso != null ? String(e.peso) : e.weight_grams != null ? String(e.weight_grams) : "";
    const weightGrams = weightRaw ? parseIntSafe(weightRaw) : 0;
    if (weightGrams == null || weightGrams < 0) return { ok: false, message: "Variação com peso inválido." };
    const attrsRaw = e.atributos ?? e.attributes;
    const attributes: Record<string, string> = {};
    if (attrsRaw && typeof attrsRaw === "object" && !Array.isArray(attrsRaw)) {
      for (const [k, v] of Object.entries(attrsRaw as Record<string, unknown>)) {
        if (v == null) continue;
        attributes[String(k)] = String(v);
      }
    }
    const imageRaw = e.imagem ?? e.image_url;
    const imageUrl = typeof imageRaw === "string" && isValidImageUrl(imageRaw.trim()) ? imageRaw.trim() : null;
    items.push({
      sku: String(e.sku ?? "").trim(),
      name: variationName,
      attributes,
      priceCents,
      promoPriceCents,
      stock,
      weightGrams: weightGrams ?? 0,
      imageUrl,
    });
  }
  return { ok: true, items };
}

export async function validateAndPreview(
  db: Db,
  input: { file: string; filename?: string; mime?: string; sizeBytes?: number },
): Promise<CsvPreview> {
  const errors: CsvRowError[] = [];
  const warnings: string[] = [];
  const contentRaw = typeof input.file === "string" ? input.file : "";
  const content = stripBom(contentRaw);
  const checksum = csvChecksum(content);
  const sizeBytes = input.sizeBytes ?? Buffer.byteLength(content, "utf8");

  if (sizeBytes > CSV_MAX_BYTES) {
    errors.push({
      line: 0,
      code: "file_too_large",
      message: `Arquivo acima do limite (${CSV_MAX_BYTES} bytes).`,
    });
    return { checksum, header: [], totalLines: 0, valid: 0, invalid: 0, wouldCreate: 0, wouldUpdate: 0, rejected: 0, errors, warnings, rows: [] };
  }

  const ext = (input.filename ?? "").toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";
  if (input.filename && ext && !CSV_ALLOWED_EXT.has(ext)) {
    errors.push({ line: 0, code: "invalid_extension", message: `Extensão não permitida: ${ext}` });
  }
  const mime = ((input.mime ?? "").toLowerCase().split(";")[0] ?? "").trim();
  if (input.mime != null && !CSV_ALLOWED_MIME.has(mime)) {
    errors.push({ line: 0, code: "invalid_mime", message: `MIME não permitido: ${input.mime}` });
  }
  if (errors.some((e) => e.code === "file_too_large" || e.code === "invalid_extension" || e.code === "invalid_mime")) {
    return { checksum, header: [], totalLines: 0, valid: 0, invalid: 0, wouldCreate: 0, wouldUpdate: 0, rejected: 0, errors, warnings, rows: [] };
  }

  const lines = content.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const nonEmpty = lines.map((l, i) => ({ line: i + 1, raw: l })).filter((x) => x.raw.trim() !== "");
  if (nonEmpty.length === 0) {
    errors.push({ line: 0, code: "empty_file", message: "Arquivo CSV vazio." });
    return { checksum, header: [], totalLines: 0, valid: 0, invalid: 0, wouldCreate: 0, wouldUpdate: 0, rejected: 0, errors, warnings, rows: [] };
  }

  let header: string[] = [];
  let dataStart = 0;
  const firstFields = parseCsvLine(nonEmpty[0]!.raw);
  if (isHeaderLine(firstFields)) {
    header = firstFields.map(normHeader);
    dataStart = 1;
    const unknown = header.filter((h) => h && !KNOWN_HEADERS.has(h));
    if (unknown.length) warnings.push(`Colunas desconhecidas ignoradas: ${unknown.join(", ")}`);
    if (!header.includes("sku")) errors.push({ line: nonEmpty[0]!.line, code: "missing_header", field: "sku", message: "Cabeçalho obrigatório ausente: sku" });
    if (!(header.includes("slug") || header.includes("nome") || header.includes("name"))) {
      errors.push({ line: nonEmpty[0]!.line, code: "missing_header", field: "slug/nome", message: "Cabeçalho exige slug ou nome" });
    }
    const hasCat = header.some((h) => ["category_slug","categoria_slug","categoryslug","categories","category","categoria","categorias"].includes(h));
    const hasPrice = header.some((h) => ["preco","price","preco_cents","price_cents","regular_price"].includes(h));
    if (header.includes("regular_price")) {
      warnings.push("Formato WooCommerce detectado (Regular price/Categories). Confira a condição (novo/usado/seminovo) linha a linha na prévia antes de confirmar — o WooCommerce não exporta esse campo.");
    }
    if (!hasCat) errors.push({ line: nonEmpty[0]!.line, code: "missing_header", field: "category_slug", message: "Cabeçalho obrigatório ausente: category_slug" });
    if (!hasPrice) errors.push({ line: nonEmpty[0]!.line, code: "missing_header", field: "preco", message: "Cabeçalho obrigatório ausente: preco" });
  } else {
    errors.push({ line: nonEmpty[0]!.line, code: "missing_header", message: "Cabeçalho ausente ou inválido. Primeira linha deve conter colunas (ex.: slug;nome;sku;preco;category_slug)." });
  }

  if (errors.some((e) => e.code === "missing_header")) {
    return { checksum, header, totalLines: nonEmpty.length, valid: 0, invalid: nonEmpty.length, wouldCreate: 0, wouldUpdate: 0, rejected: nonEmpty.length, errors, warnings, rows: [] };
  }

  // preload categories/brands for validation
  const [cats, brs] = await Promise.all([
    db.select({ id: schema.categories.id, slug: schema.categories.slug }).from(schema.categories),
    db.select({ id: schema.brands.id, slug: schema.brands.slug }).from(schema.brands),
  ]);
  const catBySlug = new Map(cats.map((c) => [c.slug, c.id]));
  const brandBySlug = new Map(brs.map((b) => [b.slug, b.id]));

  const seenSkus = new Map<string, number>();
  const seenVariationSkus = new Map<string, number>();
  const rows: CsvPreviewRow[] = [];
  const skuList: string[] = [];

  for (let i = dataStart; i < nonEmpty.length; i++) {
    const { line, raw } = nonEmpty[i]!;
    const fields = parseCsvLine(raw);
    const mapped = header.length ? mapRow(header, fields) : mapRow([], fields);
    const rowErrs: CsvRowError[] = [];
    const rowWarns: string[] = [];

    let sku = get(mapped, "sku");
    let slug = get(mapped, "slug");
    let name = get(mapped, "nome", "name");
    // Categoria: slug direto (nosso formato) ou nome do export WooCommerce
    // ("Rifles de Airsoft, AEG" / "Cat > Subcat") — slugifica a primeira/última.
    let categorySlug = get(mapped, "category_slug", "categoria_slug", "categoryslug");
    if (!categorySlug) {
      const categoryName = get(mapped, "categories", "category", "categoria", "categorias");
      if (categoryName) {
        const first = categoryName.split(",")[0] ?? "";
        const leaf = first.split(">").pop() ?? first;
        categorySlug = leaf
          .trim()
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/(^-|-$)/g, "");
      }
    }
    const brandSlug = get(mapped, "brand_slug", "marca_slug", "brandslug");
    let condicao = get(mapped, "condicao", "condition").toLowerCase() || "novo";
    const priceRaw = get(mapped, "preco_cents", "price_cents") || get(mapped, "preco", "price", "regular_price");
    const promoRaw = get(mapped, "preco_promocional", "promo_cents", "promo", "sale_price");
    const stockRaw = get(mapped, "estoque", "stock") || "0";
    const stockMinRaw = get(mapped, "estoque_minimo", "stock_min") || "0";
    const weightRaw = get(mapped, "peso_g", "weight_grams", "weight");

    // colunas textuais do produto (gravadas no banco e exibidas na vitrine)
    let shortDescription = get(mapped, "descricao", "description");
    let description = get(mapped, "descricao_tecnica", "technical_description");
    let tags = get(mapped, "tags");
    let estadoConservacao = get(mapped, "estado_conservacao", "conservacao");
    let itensInclusos = get(mapped, "itens_inclusos", "acessorios");
    const imagesRaw = get(mapped, "imagens", "imagem", "images");
    const variationsRaw = get(mapped, "variacoes", "variations");
    const garantiaRaw = get(mapped, "garantia_dias", "garantia");
    const publishedRaw = get(mapped, "publicado", "published");
    const featuredRaw = get(mapped, "destaque", "featured");
    const ageRaw = get(mapped, "exige_18plus", "exige18plus");

    // neutralize formula injection in text fields
    for (const [k, v] of [
      ["sku", sku],
      ["slug", slug],
      ["nome", name],
      ["category_slug", categorySlug],
      ["brand_slug", brandSlug],
      ["descricao", shortDescription],
      ["descricao_tecnica", description],
      ["tags", tags],
      ["estado_conservacao", estadoConservacao],
      ["itens_inclusos", itensInclusos],
    ] as const) {
      const n = neutralizeCsvFormula(v);
      if (n.changed) rowWarns.push(`Campo ${k}: prefixo de fórmula neutralizado.`);
      if (k === "sku") sku = n.value;
      if (k === "slug") slug = n.value;
      if (k === "nome") name = n.value;
      if (k === "descricao") shortDescription = n.value;
      if (k === "descricao_tecnica") description = n.value;
      if (k === "tags") tags = n.value;
      if (k === "estado_conservacao") estadoConservacao = n.value;
      if (k === "itens_inclusos") itensInclusos = n.value;
    }

    // Texto vindo do espelho/planilha chega escapado ("G&#038;G", "BB&#8217;S").
    // Limpa na entrada para a vitrine, a busca e o admin lerem a mesma coisa —
    // e para o banco não guardar HTML cru.
    name = cleanText(name);
    shortDescription = cleanText(shortDescription);
    description = cleanText(description);
    tags = cleanText(tags);
    estadoConservacao = cleanText(estadoConservacao);
    itensInclusos = cleanText(itensInclusos);

    // Export WooCommerce: linha de variação não é produto — o pai deve vir
    // com preço/estoque próprios ou a coluna `variacoes` (JSON). Recusa
    // explícita em vez de criar um produto por variação sem querer.
    if (get(mapped, "type").toLowerCase() === "variation") {
      rowErrs.push({
        line,
        field: "type",
        code: "unsupported_variation_row",
        message: "Linha de variação do WooCommerce não é importada como produto. Importe o produto pai (simple) ou use a coluna variacoes (JSON) com preço/estoque de cada variação.",
      });
    }

    if (!sku) rowErrs.push({ line, field: "sku", code: "missing_sku", message: "SKU ausente." });
    if (sku && sku.length > 64) rowErrs.push({ line, field: "sku", code: "invalid_sku", message: "SKU excede 64 caracteres." });
    if (sku) {
      const prev = seenSkus.get(sku);
      if (prev != null) rowErrs.push({ line, field: "sku", code: "duplicate_sku_file", message: `SKU duplicado no arquivo (linha ${prev}).`, value: sku });
      else seenSkus.set(sku, line);
    }
    if (!slug && name) slug = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    if (!slug) rowErrs.push({ line, field: "slug", code: "missing_slug", message: "slug ausente." });
    if (slug && !/^[a-z0-9-]+$/.test(slug)) rowErrs.push({ line, field: "slug", code: "invalid_slug", message: "Slug inválido (use letras minúsculas, números e hífen).", value: slug });
    if (!name) rowErrs.push({ line, field: "nome", code: "missing_name", message: "Nome ausente." });

    const priceCents = parseMoneyCents(priceRaw);
    if (priceCents == null) rowErrs.push({ line, field: "preco", code: "invalid_price", message: "Preço inválido ou ausente.", value: priceRaw });
    else if (priceCents < 0) rowErrs.push({ line, field: "preco", code: "negative_price", message: "Preço não pode ser negativo.", value: priceRaw });

    const promoCents = promoRaw ? parseMoneyCents(promoRaw) : null;
    if (promoRaw && promoCents == null) rowErrs.push({ line, field: "preco_promocional", code: "invalid_promo", message: "Preço promocional inválido.", value: promoRaw });
    if (promoCents != null && promoCents < 0) rowErrs.push({ line, field: "preco_promocional", code: "negative_promo", message: "Preço promocional não pode ser negativo.", value: promoRaw });

    const stock = parseIntSafe(stockRaw);
    if (stock == null || !Number.isInteger(stock)) rowErrs.push({ line, field: "estoque", code: "invalid_stock", message: "Estoque inválido.", value: stockRaw });
    else if (stock < 0) rowErrs.push({ line, field: "estoque", code: "negative_stock", message: "Estoque não pode ser negativo.", value: stockRaw });

    const weightGrams = weightRaw ? parseIntSafe(weightRaw) : 0;
    if (weightRaw && (weightGrams == null || weightGrams < 0)) {
      rowErrs.push({ line, field: "peso_g", code: "invalid_weight", message: "Peso inválido (gramas inteiros ≥ 0).", value: weightRaw });
    }

    if (!CONDICOES.has(condicao)) rowErrs.push({ line, field: "condicao", code: "invalid_condition", message: "Condição inválida (novo|usado|seminovo).", value: condicao });

    if (!categorySlug) rowErrs.push({ line, field: "category_slug", code: "missing_category", message: "Categoria (slug) ausente." });
    else if (!catBySlug.has(categorySlug)) rowErrs.push({ line, field: "category_slug", code: "category_not_found", message: `Categoria não encontrada: ${categorySlug}`, value: categorySlug });

    if (brandSlug && !brandBySlug.has(brandSlug)) rowErrs.push({ line, field: "brand_slug", code: "brand_not_found", message: `Marca não encontrada: ${brandSlug}`, value: brandSlug });

    // --- campos derivados das colunas novas -------------------------------
    const published = parseBool(publishedRaw, false);
    const featured = parseBool(featuredRaw, false);
    const ageRestricted = parseBool(ageRaw, false);

    const stockMin = parseIntSafe(stockMinRaw);
    if (stockMin != null && stockMin < 0) rowErrs.push({ line, field: "estoque_minimo", code: "negative_stock_min", message: "Estoque mínimo não pode ser negativo.", value: stockMinRaw });

    let garantiaDias: number | null = null;
    if (garantiaRaw) {
      const g = parseIntSafe(garantiaRaw);
      if (g == null || g < 0) rowErrs.push({ line, field: "garantia_dias", code: "invalid_garantia", message: "Garantia inválida (dias inteiros ≥ 0).", value: garantiaRaw });
      else garantiaDias = g;
    }

    const images = parseImages(imagesRaw);
    if (imagesRaw && images.length === 0) {
      rowErrs.push({ line, field: "imagens", code: "invalid_images", message: "Nenhuma URL de imagem válida na coluna.", value: imagesRaw.slice(0, 120) });
    }

    const variations: CsvVariation[] = [];
    if (variationsRaw) {
      const parsed = parseVariations(variationsRaw);
      if (!parsed.ok) {
        rowErrs.push({ line, field: "variacoes", code: "invalid_variations", message: parsed.message, value: variationsRaw.slice(0, 120) });
      } else {
        parsed.items.forEach((v, idx) => {
          if (!v.sku) {
            rowErrs.push({ line, field: "variacoes", code: "invalid_variation_sku", message: `Variação ${idx + 1} sem SKU.` });
            return;
          }
          if (v.sku.length > 64) {
            rowErrs.push({ line, field: "variacoes", code: "invalid_variation_sku", message: `SKU da variação ${idx + 1} excede 64 caracteres.`, value: v.sku });
            return;
          }
          const prevVar = seenVariationSkus.get(v.sku);
          if (prevVar != null) {
            rowErrs.push({ line, field: "variacoes", code: "duplicate_variation_sku", message: `SKU de variação duplicado no arquivo (linha ${prevVar}).`, value: v.sku });
            return;
          }
          if (seenSkus.has(v.sku)) {
            rowErrs.push({ line, field: "variacoes", code: "duplicate_variation_sku", message: `SKU de variação colide com o SKU de um produto (linha ${seenSkus.get(v.sku)}).`, value: v.sku });
            return;
          }
          seenVariationSkus.set(v.sku, line);
          variations.push(v);
        });
      }
    }

    const present = header.filter((h) => h && mapped[h] !== undefined);

    const ok = rowErrs.length === 0;
    rows.push({
      line,
      action: ok ? "create" : "error",
      sku,
      slug,
      name,
      categorySlug,
      brandSlug: brandSlug || undefined,
      condicao,
      priceCents: priceCents ?? 0,
      promoPriceCents: promoCents,
      stock: stock ?? 0,
      stockMin: stockMin ?? 0,
      weightGrams: weightGrams ?? 0,
      published,
      featured,
      ageRestricted,
      shortDescription,
      description,
      technicalDescription: "",
      tags,
      estadoConservacao,
      itensInclusos,
      garantiaDias,
      images,
      variations,
      present,
      errors: rowErrs,
      warnings: rowWarns,
    });
    if (sku) skuList.push(sku);
  }

  // resolve create/update by existing SKU **ou** slug existente (sem silent overwrite:
  // a ação é sempre mostrada). Produto com matriz de variações não tem variante com o
  // SKU pai — o slug é o que resolve o vínculo na segunda passagem.
  const uniqueSkus = [...new Set(skuList.filter(Boolean))];
  const uniqueSlugs = [...new Set(rows.map((r) => r.slug).filter(Boolean))];
  const [existing, existingProducts] = await Promise.all([
    uniqueSkus.length
      ? db
          .select({
            sku: schema.productVariants.sku,
            variantId: schema.productVariants.id,
            productId: schema.productVariants.productId,
            priceCents: schema.productVariants.priceCents,
            physical: schema.inventory.physical,
          })
          .from(schema.productVariants)
          .leftJoin(schema.inventory, eq(schema.inventory.variantId, schema.productVariants.id))
          .where(inArray(schema.productVariants.sku, uniqueSkus))
      : Promise.resolve([]),
    uniqueSlugs.length
      ? db
          .select({ id: schema.products.id, slug: schema.products.slug })
          .from(schema.products)
          .where(inArray(schema.products.slug, uniqueSlugs))
      : Promise.resolve([]),
  ]);
  const existingBySku = new Map(existing.map((e) => [e.sku, e]));
  const existingSlugs = new Set(existingProducts.map((p) => p.slug));
  for (const r of rows) {
    if (r.action === "error") continue;
    r.action = existingBySku.has(r.sku) || existingSlugs.has(r.slug) ? "update" : "create";
    const ex = existingBySku.get(r.sku);
    r.before = ex ? { priceCents: ex.priceCents ?? 0, stock: ex.physical ?? 0 } : null;
  }

  const valid = rows.filter((r) => r.action !== "error").length;
  const invalid = rows.filter((r) => r.action === "error").length;
  const wouldCreate = rows.filter((r) => r.action === "create").length;
  const wouldUpdate = rows.filter((r) => r.action === "update").length;
  const flatErrors = [...errors, ...rows.flatMap((r) => r.errors)];
  return {
    checksum,
    header,
    totalLines: nonEmpty.length,
    valid,
    invalid,
    wouldCreate,
    wouldUpdate,
    rejected: invalid,
    errors: flatErrors,
    warnings: [...warnings, ...rows.flatMap((r) => r.warnings)],
    rows,
  };
}

export async function confirmAndApply(
  db: Db,
  input: { file: string; filename?: string; mime?: string; sizeBytes?: number; checksum: string; actorUserId?: string | null; actorLabel?: string | null },
): Promise<CsvApplyResult> {
  const content = stripBom(typeof input.file === "string" ? input.file : "");
  const actual = csvChecksum(content);
  if (actual !== input.checksum) {
    return { checksum: actual, created: 0, updated: 0, rejected: 0, errors: [{ line: 0, code: "checksum_mismatch", message: "O arquivo mudou desde a pré-visualização. Gere um novo preview." }], warnings: [] };
  }

  const preview = await validateAndPreview(db, { file: input.file, filename: input.filename, mime: input.mime, sizeBytes: input.sizeBytes });
  if (preview.errors.some((e) => e.code === "file_too_large" || e.code === "invalid_extension" || e.code === "invalid_mime" || e.code === "empty_file" || e.code === "missing_header")) {
    return { checksum: actual, created: 0, updated: 0, rejected: preview.rejected, errors: preview.errors, warnings: preview.warnings };
  }

  // Transacional: ou aplica todas as linhas válidas, ou nenhuma. Linhas inválidas são rejeitadas (não aplicadas) — se houver inválidas, rejeitamos a confirmação inteira para evitar aplicação parcial silenciosa? 
  // Spec: "erros por linha; resumo de incluídos, atualizados e rejeitados; ... rollback em caso de falha; ... nenhuma sobrescrita silenciosa; mensagens claras"
  // Melhor: se houver erros de validação, não aplicar nada e retornar rejeitados (operador corrige). Isso é claro e seguro.
  if (preview.invalid > 0) {
    return { checksum: actual, created: 0, updated: 0, rejected: preview.rejected, errors: preview.errors, warnings: preview.warnings };
  }

  const validRows = preview.rows.filter((r) => r.action === "create" || r.action === "update");
  // preload maps
  const [cats, brs] = await Promise.all([
    db.select({ id: schema.categories.id, slug: schema.categories.slug }).from(schema.categories),
    db.select({ id: schema.brands.id, slug: schema.brands.slug }).from(schema.brands),
  ]);
  const catBySlug = new Map(cats.map((c) => [c.slug, c.id]));
  const brandBySlug = new Map(brs.map((b) => [b.slug, b.id]));

  let created = 0;
  let updated = 0;
  const applyErrors: CsvRowError[] = [];

  try {
    await db.transaction(async (tx) => {
      // Re-resolve existing within tx for consistency
      const skus = validRows.map((r) => r.sku);
      const existing = skus.length
        ? await tx.select({ sku: schema.productVariants.sku, variantId: schema.productVariants.id, productId: schema.productVariants.productId })
            .from(schema.productVariants).where(inArray(schema.productVariants.sku, skus))
        : [];
      const existingBySku = new Map(existing.map((e) => [e.sku, e]));

      // Matriz de variações: insere as que ainda não existem. Idempotente — nunca apaga
      // variação já cadastrada (regra "sem sobrescrita silenciosa").
      const insertVariations = async (row: CsvPreviewRow, productId: string) => {
        for (const v of row.variations) {
          const jaExiste = await tx
            .select({ id: schema.productVariants.id })
            .from(schema.productVariants)
            .where(eq(schema.productVariants.sku, v.sku))
            .limit(1);
          if (jaExiste.length) continue;
          const [variant] = await tx.insert(schema.productVariants).values({
            productId, sku: v.sku, name: v.name || row.name, priceCents: v.priceCents,
            promoPriceCents: v.promoPriceCents, weightGrams: v.weightGrams ?? 0, active: true,
          } as any).returning();
          await tx.insert(schema.inventory).values({ variantId: variant!.id, physical: v.stock, reserved: 0, minQuantity: row.stockMin } as any);
        }
      };

      for (const r of validRows) {
        const categoryId = catBySlug.get(r.categorySlug);
        if (!categoryId) { applyErrors.push({ line: r.line, field: "category_slug", code: "category_not_found", message: `Categoria não encontrada: ${r.categorySlug}` }); throw new Error("rollback"); }
        const brandId = r.brandSlug ? brandBySlug.get(r.brandSlug) ?? null : null;
        if (r.brandSlug && !brandId) { applyErrors.push({ line: r.line, field: "brand_slug", code: "brand_not_found", message: `Marca não encontrada: ${r.brandSlug}` }); throw new Error("rollback"); }

        // Campos do produto: só escreve o que veio no arquivo (coluna ausente = preserva).
        // Marca e condição são opcionais no CSV: sem a coluna, o update não pode
        // apagar a marca nem voltar a condição para o default "novo" — coluna
        // presente (mesmo vazia) é comando explícito e continua sendo aplicada.
        const productValues: Record<string, unknown> = {
          name: r.name,
          slug: r.slug,
          categoryId,
          updatedAt: new Date(),
        };
        if (r.present.includes("brand_slug") || r.present.includes("marca_slug") || r.present.includes("brandslug")) {
          productValues.brandId = brandId;
        }
        if (r.present.includes("condicao") || r.present.includes("condition")) {
          productValues.condicao = r.condicao;
        }
        if (r.present.includes("descricao") || r.present.includes("description")) productValues.shortDescription = r.shortDescription;
        if (r.present.includes("descricao_tecnica") || r.present.includes("technical_description")) productValues.description = r.description;
        if (r.present.includes("tags")) productValues.tags = r.tags;
        if (r.present.includes("estado_conservacao") || r.present.includes("conservacao")) productValues.estado_conservacao = r.estadoConservacao;
        if (r.present.includes("itens_inclusos") || r.present.includes("acessorios")) productValues.itens_inclusos = r.itensInclusos;
        if ((r.present.includes("garantia_dias") || r.present.includes("garantia")) && r.garantiaDias != null) productValues.garantia_dias = r.garantiaDias;
        if (r.present.includes("publicado") || r.present.includes("published")) {
          productValues.published = r.published;
          productValues.publishedAt = r.published ? new Date() : null;
        }
        if (r.present.includes("destaque") || r.present.includes("featured")) productValues.featured = r.featured;
        if (r.present.includes("exige_18plus") || r.present.includes("exige18plus")) productValues.ageRestricted = r.ageRestricted;

        const hasImagesColumn = r.present.includes("imagens") || r.present.includes("imagem") || r.present.includes("images");
        const hasStockColumn = r.present.includes("estoque") || r.present.includes("stock");
        const hasStockMinColumn = r.present.includes("estoque_minimo") || r.present.includes("stock_min");
        const hasPromoColumn = r.present.includes("preco_promocional") || r.present.includes("promo_cents") || r.present.includes("promo") || r.present.includes("sale_price");
        const hasWeightColumn = r.present.includes("peso_g") || r.present.includes("weight_grams") || r.present.includes("weight");

        const ex = existingBySku.get(r.sku);
        if (ex) {
          // Atualização por SKU: atualiza variante (preço/nome) — explícita, sem sobrescrita silenciosa de produto não relacionado.
          // `promo_price_cents` só é tocado quando a coluna veio no arquivo — senão o desconto existente é preservado.
          const variantValues: Record<string, unknown> = { name: r.name, priceCents: r.priceCents };
          if (hasPromoColumn) variantValues.promoPriceCents = r.promoPriceCents;
          if (hasWeightColumn) variantValues.weightGrams = r.weightGrams;
          await tx.update(schema.productVariants)
            .set(variantValues as any)
            .where(eq(schema.productVariants.id, ex.variantId));
          // atualiza produto associado (campos seguros/solicitados)
          await tx.update(schema.products).set(productValues as any).where(eq(schema.products.id, ex.productId));
          // imagens: substitui a lista do produto (coluna presente = comando explícito)
          if (hasImagesColumn) {
            await tx.delete(schema.productImages).where(eq(schema.productImages.productId, ex.productId));
            if (r.images.length) {
              await tx.insert(schema.productImages).values(r.images.map((url, i) => ({
                productId: ex.productId, url, alt: r.name.slice(0, 200), kind: "image", position: i,
              })));
            }
          }
          // estoque: só é tocado quando a coluna veio no arquivo — saldo existente é preservado
          if (hasStockColumn || hasStockMinColumn) {
            const inv = await tx.select().from(schema.inventory).where(eq(schema.inventory.variantId, ex.variantId)).limit(1);
            const physical = hasStockColumn ? r.stock : inv[0]?.physical ?? 0;
            const minQuantity = hasStockMinColumn ? r.stockMin : inv[0]?.minQuantity ?? 0;
            if (inv[0]) {
              const before = inv[0].physical;
              await tx.update(schema.inventory).set({ physical, minQuantity, updatedAt: new Date() }).where(eq(schema.inventory.variantId, ex.variantId));
              if (before !== physical) {
                await tx.insert(schema.inventoryMovements).values({
                  variantId: ex.variantId,
                  type: "ajuste",
                  quantity: Math.abs(physical - before),
                  physicalBefore: before,
                  physicalAfter: physical,
                  reservedBefore: inv[0].reserved,
                  reservedAfter: inv[0].reserved,
                  reason: "Importação CSV (atualização por SKU)",
                  userId: input.actorUserId ?? undefined,
                } as any);
              }
            } else {
              await tx.insert(schema.inventory).values({ variantId: ex.variantId, physical, reserved: 0, minQuantity } as any);
            }
          }
          // matriz de variações: insere as que ainda não existem (idempotente; nunca apaga)
          if (r.variations.length) {
            await insertVariations(r, ex.productId);
          }
          updated++;
        } else {
          let product = (await tx.select().from(schema.products).where(eq(schema.products.slug, r.slug)).limit(1))[0];
          const produtoExistia = Boolean(product);
          if (!product) {
            const insertValues: Record<string, unknown> = { ...productValues };
            // defaults do schema quando a coluna não veio no arquivo
            if (!("shortDescription" in insertValues)) insertValues.shortDescription = "";
            if (!("description" in insertValues)) insertValues.description = "";
            if (!("published" in insertValues)) insertValues.published = false;
            if (!("featured" in insertValues)) insertValues.featured = false;
            if (!("ageRestricted" in insertValues)) insertValues.ageRestricted = false;
            if (!("tags" in insertValues)) insertValues.tags = "";
            if (!("brandId" in insertValues)) insertValues.brandId = null;
            if (!("condicao" in insertValues)) insertValues.condicao = r.condicao;
            if (!("garantia_dias" in insertValues)) insertValues.garantia_dias = 30;
            [product] = await tx.insert(schema.products).values(insertValues as any).returning();
          } else {
            // slug já existe: vínculo explícito por slug — atualizar metadados básicos (não silencioso, é a regra de resolução)
            await tx.update(schema.products).set(productValues as any).where(eq(schema.products.id, product.id));
          }
          // Mesma regra do caminho por SKU: coluna presente substitui a lista
          // (presente e vazia limpa); coluna ausente preserva o que já existe.
          if (hasImagesColumn) {
            await tx.delete(schema.productImages).where(eq(schema.productImages.productId, product!.id));
            if (r.images.length) {
              await tx.insert(schema.productImages).values(r.images.map((url, i) => ({
                productId: product!.id, url, alt: r.name.slice(0, 200), kind: "image", position: i,
              })));
            }
          }
          if (r.variations.length) {
            // matriz completa: uma variante por item, cada uma com estoque próprio
            await insertVariations(r, product!.id);
          } else {
            const [variant] = await tx.insert(schema.productVariants).values({
              productId: product!.id, sku: r.sku, name: r.name, priceCents: r.priceCents, promoPriceCents: r.promoPriceCents, weightGrams: r.weightGrams ?? 0, active: true,
            } as any).returning();
            await tx.insert(schema.inventory).values({ variantId: variant!.id, physical: r.stock, reserved: 0, minQuantity: r.stockMin } as any);
          }
          // Produto com slug já existente = atualização, não criação (contador honesto).
          if (produtoExistia) updated++;
          else created++;
        }
      }
    });
  } catch (e) {
    // rollback automático pelo Drizzle/tx
    return { checksum: actual, created: 0, updated: 0, rejected: validRows.length, errors: applyErrors.length ? applyErrors : [{ line: 0, code: "transaction_rollback", message: "Falha na aplicação; nenhuma alteração foi gravada (rollback)." }], warnings: preview.warnings };
  }

  return { checksum: actual, created, updated, rejected: 0, errors: [], warnings: preview.warnings };
}
