// language: TS, file: apps/api/src/services/catalog-import.test.ts, target: vitest + PGlite
// Importador × export WooCommerce (loja antiga): "Regular price"/"Sale price"/
// "Categories" (nomes) precisam mapear para preço/promo/categoria-slug; linha
// de variação é recusada com explicação, nunca vira produto silencioso.
import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { validateAndPreview } from "./catalog-import.js";

let db: any;
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
  const [existing] = await db
    .select({ id: schema.categories.id })
    .from(schema.categories)
    .where(eq(schema.categories.slug, "rifles-de-airsoft"));
  if (!existing) {
    await db.insert(schema.categories).values({
      name: "Rifles de Airsoft",
      slug: "rifles-de-airsoft",
      ageRestricted: true,
      active: true,
    });
  }
});

describe("importador CSV — formato WooCommerce", () => {
  it("mapeia Regular price/Sale price/Categories e recusa linha variation", async () => {
    const csv = [
      "Type,SKU,Name,Published,Short description,Description,Regular price,Sale price,Stock,Weight,Categories,Images",
      `simple,WOO-${RUN},"Réplica AEG Teste &#038; Pro",1,"Curta e simples","Descrição longa do produto",1299.90,1099.90,3,500,"Rifles de Airsoft, AEG","https://old.example.com/a.jpg, https://old.example.com/b.jpg"`,
      `variation,WOO-${RUN}-A,"Réplica AEG Teste",1,,,999.90,,1,450,"Rifles de Airsoft","https://old.example.com/a.jpg"`,
    ].join("\n");

    const preview = await validateAndPreview(db, {
      file: csv,
      filename: "woocommerce.csv",
      mime: "text/csv",
    });

    expect(preview.warnings.join(" ")).toMatch(/WooCommerce/);
    expect(preview.rows).toHaveLength(2);

    const [simple, variation] = preview.rows;
    expect(simple!.action).not.toBe("error");
    expect(simple!.slug).toBe("replica-aeg-teste-pro");
    expect(simple!.categorySlug).toBe("rifles-de-airsoft");
    expect(simple!.priceCents).toBe(129990);
    expect(simple!.promoPriceCents).toBe(109990);
    expect(simple!.stock).toBe(3);
    expect(simple!.weightGrams).toBe(500);
    expect(simple!.published).toBe(true);
    expect(simple!.images).toHaveLength(2);
    expect(simple!.name).toContain("&");

    expect(variation!.action).toBe("error");
    expect(variation!.errors.some((e) => e.code === "unsupported_variation_row")).toBe(true);
  });
});
