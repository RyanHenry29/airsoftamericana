// language: TS, file: apps/api/src/cli/enrich-weights-from-specs.ts, target: tsx (apps/api)
/**
 * Enriquece peso (g) das variantes migradas a partir do texto público já
 * importado (fichas técnicas costumam trazer "Peso (g): 1950"). Só casa
 * padrão explícito com unidade; ambíguo ou sem unidade fica de fora.
 * Uso: npm run catalog:enrich-weights [-- --apply]   (API parada — lock PGlite)
 */
import { pathToFileURL } from "node:url";
import { eq, sql } from "drizzle-orm";
import { decodeHtmlEntities } from "@airsoft/shared";
import { getDb, closeDb, schema } from "../db/index.js";

const APPLY = process.argv.includes("--apply");
const SNIPPETS = process.argv.includes("--snippets");

/** Número em contexto de peso: "1.950" g = milhar pt-BR (não 1.95); "2,5" kg = decimal. */
export function parseWeightNumber(raw: string, isKg: boolean): number | null {
  let s = raw.replace(/[^\d.,]/g, "");
  if (!s) return null;
  if (!isKg && /^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, "");
  } else if (!isKg && /^\d{1,3},\d{3}$/.test(s)) {
    // "2,800 GRAMAS" / "0,620g": milhar com vírgula (ou kg decimal rotulado em g)
    s = s.replace(",", "");
  } else if (s.includes(",") && s.includes(".")) {
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (s.includes(",")) {
    s = s.replace(",", ".");
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

type WeightUnit = "g" | "kg" | "oz";
const WEIGHT_PATTERNS: Array<{ re: RegExp; unit: WeightUnit }> = [
  { re: /(?:peso|weight)\s+em\s+gramas\s*[:\-]?\s*([\d.,]+)/i, unit: "g" },
  { re: /peso\s*\(g\)\s*[:\-]?\s*([\d.,]+)/i, unit: "g" },
  {
    re: /(?:peso|weight)(?:\s*(?:líquido|liquido|bruto|total|do produto|aproximado|aprox\.?))?[^0-9]{0,24}?([\d.,]+)\s*(gramas|grama|gr|g)\b/i,
    unit: "g",
  },
  {
    re: /(?:peso|weight)(?:\s*(?:líquido|liquido|bruto|total|do produto|aproximado|aprox\.?))?[^0-9]{0,24}?([\d.,]+)\s*(kg|quilos?)\b/i,
    unit: "kg",
  },
  {
    re: /(?:peso|weight)(?:\s*(?:líquido|liquido|bruto|total|do produto|aproximado|aprox\.?))?[^0-9]{0,24}?([\d.,]+)\s*(oz|onças|oncas)\b/i,
    unit: "oz",
  },
];

export function extractWeightGrams(text: string): { grams: number; matched: string } | null {
  // Fichas legadas trazem entidades HTML ("Peso &#8211; 392g"): os dígitos da
  // entidade quebravam o [^0-9] entre "peso" e o número. Decodificar antes
  // (mesma fonte única do catálogo) sem tocar nos valores já extraídos.
  const clean = decodeHtmlEntities(text);
  for (const { re, unit } of WEIGHT_PATTERNS) {
    const m = clean.match(re);
    if (!m || m.index == null) continue;
    // Guardas anti-falso-positivo: peso do gatilho (arrasto) e peso unitário ("(cada)").
    if (/gatilho/i.test(m[0])) continue;
    if (/\bcada\b/i.test(clean.slice(m.index, m.index + m[0].length + 24))) continue;
    const value = parseWeightNumber(m[1]!, unit === "kg");
    if (value == null) continue;
    const grams = Math.round(unit === "kg" ? value * 1000 : unit === "oz" ? value * 28.349523125 : value);
    if (grams < 5 || grams > 20000) continue;
    return { grams, matched: m[0].slice(0, 60) };
  }
  return null;
}

async function main() {
  if ((process.env.DATABASE_URL ?? "").trim()) {
    console.error("RECUSADO: DATABASE_URL definida — enriquecimento só no PGlite local.");
    process.exit(1);
  }
  const db = await getDb();
  try {
    const rows = await db
      .select({
        variantId: schema.productVariants.id,
        slug: schema.products.slug,
        name: schema.products.name,
        description: schema.products.description,
        shortDescription: schema.products.shortDescription,
      })
      .from(schema.productVariants)
      .innerJoin(schema.products, eq(schema.products.id, schema.productVariants.productId))
      .where(sql`${schema.productVariants.weightGrams} = 0`);

    const matches: Array<{ variantId: string; slug: string; grams: number; matched: string }> = [];
    for (const r of rows) {
      const found = extractWeightGrams(`${r.name}\n${r.shortDescription ?? ""}\n${r.description ?? ""}`);
      if (found) matches.push({ variantId: r.variantId, slug: r.slug, ...found });
    }

    console.log(`Variantes sem peso: ${rows.length} · com peso extraível da ficha: ${matches.length}`);
    for (const m of matches.slice(0, 12)) console.log(`  ${m.slug} -> ${m.grams}g ("${m.matched}")`);

    if (SNIPPETS) {
      const matchedIds = new Set(matches.map((m) => m.variantId));
      let shown = 0;
      for (const r of rows) {
        if (matchedIds.has(r.variantId) || shown >= 25) continue;
        const text = `${r.name}\n${r.shortDescription ?? ""}\n${r.description ?? ""}`;
        const hit = text.match(/peso|weight/i);
        if (!hit || hit.index == null) continue;
        const start = Math.max(0, hit.index - 40);
        console.log(`SNIPPET ${r.slug}: …${text.slice(start, hit.index + 90).replace(/\s+/g, " ")}…`);
        shown++;
      }
      console.log(`Snippets exibidos: ${shown}`);
    }

    if (!APPLY) {
      console.log("DRY-RUN (use --apply para gravar).");
      return;
    }
    let updated = 0;
    for (const m of matches) {
      await db
        .update(schema.productVariants)
        .set({ weightGrams: m.grams })
        .where(eq(schema.productVariants.id, m.variantId));
      updated++;
    }
    console.log(`RESULT_JSON=${JSON.stringify({ apply: true, candidates: matches.length, updated })}`);
  } finally {
    await closeDb();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(async (err) => {
    console.error("FALHOU:", err);
    try { await closeDb(); } catch { /* ignore */ }
    process.exit(1);
  });
}
