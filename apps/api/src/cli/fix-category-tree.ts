// language: TS, file: apps/api/src/cli/fix-category-tree.ts, target: tsx (apps/api)
/**
 * Reconstrói a hierarquia local de categorias a partir da taxonomia pública
 * do WooCommerce (parent por id). A migração inicial criou as 53 planas;
 * aqui só o parentId é ajustado (nenhum produto é tocado).
 * Uso: npm run catalog:fix-category-tree   (API parada — lock PGlite)
 */
import { eq } from "drizzle-orm";
import { getDb, closeDb, schema } from "../db/index.js";

if ((process.env.DATABASE_URL ?? "").trim()) {
  console.error("RECUSADO: DATABASE_URL definida — só no PGlite local.");
  process.exit(1);
}

interface WooCategory { id: number; name: string; slug: string; parent: number }

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
  return (await res.json()) as T;
}

async function main() {
  const woo: WooCategory[] = [];
  for (let page = 1; page <= 10; page++) {
    const items = await fetchJson<WooCategory[]>(
      `https://airsoftamericana.com.br/wp-json/wc/store/v1/products/categories?per_page=100&page=${page}`,
    );
    woo.push(...items);
    if (items.length < 100) break;
  }
  console.log(`Categorias WooCommerce: ${woo.length}`);
  const slugByWooId = new Map(woo.map((c) => [c.id, c.slug]));

  const db = await getDb();
  try {
    let created = 0;
    for (const cat of woo) {
      const [exists] = await db
        .select({ id: schema.categories.id })
        .from(schema.categories)
        .where(eq(schema.categories.slug, cat.slug))
        .limit(1);
      if (!exists) {
        await db.insert(schema.categories).values({
          name: cat.name.trim(),
          slug: cat.slug,
          ageRestricted: false,
          active: true,
          position: 0,
        } as never);
        created++;
      }
    }

    const locals = await db.select({ id: schema.categories.id, slug: schema.categories.slug }).from(schema.categories);
    const localBySlug = new Map(locals.map((c) => [c.slug, c.id]));

    let updated = 0;
    let roots = 0;
    for (const cat of woo) {
      const localId = localBySlug.get(cat.slug);
      if (!localId) continue;
      const parentSlug = cat.parent ? slugByWooId.get(cat.parent) : undefined;
      const parentId = parentSlug ? (localBySlug.get(parentSlug) ?? null) : null;
      if (!parentId) roots++;
      await db.update(schema.categories).set({ parentId }).where(eq(schema.categories.id, localId));
      updated++;
    }
    console.log(`RESULT_JSON=${JSON.stringify({ woo: woo.length, created, updated, roots })}`);
  } finally {
    await closeDb();
  }
}

main().catch(async (err) => {
  console.error("FALHOU:", err);
  try { await closeDb(); } catch { /* ignore */ }
  process.exit(1);
});
