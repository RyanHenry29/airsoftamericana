// language: TS, target: vitest
import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import { normalizeCatalogText } from "./catalog-text.js";

let db: any;
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

describe("backfill de texto do catálogo", () => {
  it("decodifica entidades em nomes/descrições e é idempotente", async () => {
    const [brand] = await db
      .insert(schema.brands)
      .values({ name: "G&#038;G", slug: `gg-${RUN}`, description: "Marca BB&#8217;S", active: true, position: 0 } as any)
      .returning();
    const [category] = await db
      .insert(schema.categories)
      .values({ name: "BB&#8217;S", slug: `bbs-${RUN}`, description: "Muni&ccedil;&atilde;o", ageRestricted: false, active: true, position: 0 } as any)
      .returning();
    const [product] = await db
      .insert(schema.products)
      .values({
        name: "Rifle G&#038;G",
        slug: `rifle-${RUN}`,
        shortDescription: "Descri&ccedil;&atilde;o curta",
        description: "Descri&ccedil;&atilde;o longa",
        technicalDescription: "",
        categoryId: category!.id,
        brandId: brand!.id,
        ageRestricted: false,
        featured: false,
        published: true,
        condicao: "novo",
        tags: "airsoft &amp; tático",
      } as any)
      .returning();
    const [variant] = await db
      .insert(schema.productVariants)
      .values({
        productId: product!.id,
        sku: `TXT-${RUN}`,
        name: "Padr&#227;o",
        priceCents: 1000,
        weightGrams: 100,
        active: true,
      } as any)
      .returning();
    await db.insert(schema.productImages).values({
      productId: product!.id,
      url: "https://example.invalid/txt.webp",
      alt: "Foto G&#038;G",
      kind: "image",
      position: 0,
    } as any);
    const [banner] = await db
      .insert(schema.banners)
      .values({ title: "Oferta G&#038;G", subtitle: "BB&#8217;S", eyebrow: "Novidades", ctaLabel: "Ver", kind: "hero", active: true, position: 0 } as any)
      .returning();
    const [section] = await db
      .insert(schema.homepageSections)
      .values({ kind: "featured", title: "Destaques G&#038;G", subtitle: "BB&#8217;S", position: 0, active: true, config: {} } as any)
      .returning();

    const first = await normalizeCatalogText(db);
    expect(first.products).toBeGreaterThanOrEqual(1);
    expect(first.variants).toBeGreaterThanOrEqual(1);
    expect(first.brands).toBeGreaterThanOrEqual(1);
    expect(first.categories).toBeGreaterThanOrEqual(1);
    expect(first.banners).toBeGreaterThanOrEqual(1);
    expect(first.sections).toBeGreaterThanOrEqual(1);
    expect(first.images).toBeGreaterThanOrEqual(1);

    const [p] = await db.select().from(schema.products).where(eq(schema.products.id, product!.id));
    expect(p.name).toBe("Rifle G&G");
    expect(p.shortDescription).toBe("Descrição curta");
    expect(p.tags).toBe("airsoft & tático");
    const [v] = await db.select().from(schema.productVariants).where(eq(schema.productVariants.id, variant!.id));
    expect(v.name).toBe("Padrão");
    const [b] = await db.select().from(schema.brands).where(eq(schema.brands.id, brand!.id));
    expect(b).toMatchObject({ name: "G&G", description: "Marca BB’S" });
    const [c] = await db.select().from(schema.categories).where(eq(schema.categories.id, category!.id));
    expect(c).toMatchObject({ name: "BB’S", description: "Munição" });
    const [bn] = await db.select().from(schema.banners).where(eq(schema.banners.id, banner!.id));
    expect(bn).toMatchObject({ title: "Oferta G&G", subtitle: "BB’S" });
    const [s] = await db.select().from(schema.homepageSections).where(eq(schema.homepageSections.id, section!.id));
    expect(s).toMatchObject({ title: "Destaques G&G", subtitle: "BB’S" });

    const second = await normalizeCatalogText(db);
    expect(second).toEqual({
      products: 0,
      variants: 0,
      brands: 0,
      categories: 0,
      banners: 0,
      sections: 0,
      images: 0,
    });
  });
});
