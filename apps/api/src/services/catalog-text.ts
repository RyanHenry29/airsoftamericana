import { eq } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";
import { cleanText } from "../db/text.js";
import { bannerCompat, bannerSelectCols } from "../lib/banner-columns.js";

/**
 * Higiene de texto já gravado.
 *
 * A leitura decodifica entidades HTML para não mostrar "G&#038;G" na vitrine,
 * mas isso não conserta a busca (`G&G` não casa com `G&#038;G`) nem o valor
 * editado no admin. Este backfill normaliza as tabelas de catálogo uma vez,
 * de forma idempotente: rodar duas vezes não altera nada na segunda.
 */

export type CatalogTextCounts = {
  products: number;
  variants: number;
  brands: number;
  categories: number;
  banners: number;
  sections: number;
  images: number;
};

function diff<T extends Record<string, unknown>>(
  row: T,
  fields: Array<keyof T & string>,
): Partial<T> | null {
  const patch: Partial<T> = {};
  for (const field of fields) {
    const current = row[field];
    if (typeof current !== "string") continue;
    const cleaned = cleanText(current);
    if (cleaned !== current) (patch as any)[field] = cleaned;
  }
  return Object.keys(patch).length ? patch : null;
}

export async function normalizeCatalogText(db: Db): Promise<CatalogTextCounts> {
  const counts: CatalogTextCounts = {
    products: 0,
    variants: 0,
    brands: 0,
    categories: 0,
    banners: 0,
    sections: 0,
    images: 0,
  };

  await db.transaction(async (tx: any) => {
    const productRows = await tx.select().from(schema.products);
    for (const row of productRows) {
      const patch = diff(row, [
        "name",
        "shortDescription",
        "description",
        "technicalDescription",
        "tags",
        "estado_conservacao",
        "itens_inclusos",
      ]);
      if (!patch) continue;
      await tx.update(schema.products).set(patch).where(eq(schema.products.id, row.id));
      counts.products += 1;
    }

    const variantRows = await tx.select().from(schema.productVariants);
    for (const row of variantRows) {
      const patch = diff(row, ["name"]);
      if (!patch) continue;
      await tx.update(schema.productVariants).set(patch).where(eq(schema.productVariants.id, row.id));
      counts.variants += 1;
    }

    const brandRows = await tx.select().from(schema.brands);
    for (const row of brandRows) {
      const patch = diff(row, ["name", "description"]);
      if (!patch) continue;
      await tx.update(schema.brands).set(patch).where(eq(schema.brands.id, row.id));
      counts.brands += 1;
    }

    const categoryRows = await tx.select().from(schema.categories);
    for (const row of categoryRows) {
      const patch = diff(row, ["name", "description"]);
      if (!patch) continue;
      await tx.update(schema.categories).set(patch).where(eq(schema.categories.id, row.id));
      counts.categories += 1;
    }

    const bannerRows = await tx.select(bannerSelectCols(await bannerCompat(tx as unknown as Db))).from(schema.banners);
    for (const row of bannerRows) {
      const patch = diff(row, ["title", "subtitle", "eyebrow", "ctaLabel"]);
      if (!patch) continue;
      await tx.update(schema.banners).set(patch).where(eq(schema.banners.id, row.id));
      counts.banners += 1;
    }

    const sectionRows = await tx.select().from(schema.homepageSections);
    for (const row of sectionRows) {
      const patch = diff(row, ["title", "subtitle"]);
      if (!patch) continue;
      await tx.update(schema.homepageSections).set(patch).where(eq(schema.homepageSections.id, row.id));
      counts.sections += 1;
    }

    const imageRows = await tx.select().from(schema.productImages);
    for (const row of imageRows) {
      const patch = diff(row, ["alt"]);
      if (!patch) continue;
      await tx.update(schema.productImages).set(patch).where(eq(schema.productImages.id, row.id));
      counts.images += 1;
    }
  });

  return counts;
}
