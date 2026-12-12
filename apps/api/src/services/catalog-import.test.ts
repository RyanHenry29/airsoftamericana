// language: TS, file: apps/api/src/services/catalog-import.test.ts, target: vitest + PGlite
// Importador × export WooCommerce (loja antiga): "Regular price"/"Sale price"/
// "Categories" (nomes) precisam mapear para preço/promo/categoria-slug; linha
// de variação é recusada com explicação, nunca vira produto silencioso.
import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { confirmAndApply, validateAndPreview } from "./catalog-import.js";

let db: any;
let brandIdFixture: string;
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const BRAND_SLUG = `brand-import-${RUN}`;

async function previewApply(file: string) {
  const preview = await validateAndPreview(db, { file, filename: "import.csv", mime: "text/csv" });
  const applied = await confirmAndApply(db, { file, filename: "import.csv", mime: "text/csv", checksum: preview.checksum });
  return { preview, applied };
}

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
  const [brand] = await db
    .select({ id: schema.brands.id })
    .from(schema.brands)
    .where(eq(schema.brands.slug, BRAND_SLUG));
  if (!brand) {
    const [inserted] = await db
      .insert(schema.brands)
      .values({ name: `[DEMO] Brand Import ${RUN}`, slug: BRAND_SLUG, active: true })
      .returning({ id: schema.brands.id });
    brandIdFixture = inserted.id;
  } else {
    brandIdFixture = brand.id;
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

  it("aplica a coluna Images (en) do export WooCommerce, sem aviso de coluna desconhecida", async () => {
    const sku = `IMG-EN-${RUN}`;
    const file = [
      "Type,SKU,Name,Published,Regular price,Sale price,Stock,Weight,Categories,Images",
      `simple,${sku},"[DEMO] Imagem EN ${RUN}",1,100.00,,1,500,"Rifles de Airsoft","https://old.example.com/a.jpg, https://old.example.com/b.jpg"`,
    ].join("\n");
    const { preview, applied } = await previewApply(file);
    expect(preview.warnings.join(" ")).not.toMatch(/desconhecida.*images|images.*desconhecida/i);
    expect(applied.created).toBe(1);

    const [v] = await db.select().from(schema.productVariants).where(eq(schema.productVariants.sku, sku)).limit(1);
    const imagens = await db.select().from(schema.productImages).where(eq(schema.productImages.productId, v.productId));
    expect(imagens.map((i: any) => i.url).sort()).toEqual([
      "https://old.example.com/a.jpg",
      "https://old.example.com/b.jpg",
    ]);
  });

  it("update sem colunas brand_slug/condicao preserva marca e condição existentes", async () => {
    const sku = `PRES-${RUN}`;
    const slug = `pres-${RUN}`;
    const full = [
      "sku;slug;nome;preco;category_slug;brand_slug;condicao",
      `${sku};${slug};[DEMO] Preserva;10.00;rifles-de-airsoft;${BRAND_SLUG};usado`,
    ].join("\n");
    const first = await previewApply(full);
    expect(first.applied.created).toBe(1);

    const parcial = [
      "sku;slug;nome;preco;category_slug",
      `${sku};${slug};[DEMO] Preserva Renomeado;12.00;rifles-de-airsoft`,
    ].join("\n");
    const second = await previewApply(parcial);
    expect(second.applied.updated).toBe(1);

    const [p] = await db.select().from(schema.products).where(eq(schema.products.slug, slug)).limit(1);
    expect(p.name).toBe("[DEMO] Preserva Renomeado");
    expect(p.brandId).toBe(brandIdFixture);
    expect(p.condicao).toBe("usado");
  });

  it("aceita URL de imagem relativa da própria loja e recusa protocol-relative", async () => {
    const sku = `REL-${RUN}`;
    const file = [
      "sku;slug;nome;preco;category_slug;imagens",
      `${sku};rel-${RUN};[DEMO] Relativa;10.00;rifles-de-airsoft;/produtos-migrados/abc123.jpg | https://old.example.com/b.jpg`,
    ].join("\n");
    const { preview, applied } = await previewApply(file);
    expect(preview.invalid).toBe(0);
    expect(applied.created).toBe(1);
    const [p] = await db.select().from(schema.products).where(eq(schema.products.slug, `rel-${RUN}`)).limit(1);
    const imagens = await db.select().from(schema.productImages).where(eq(schema.productImages.productId, p.id));
    expect(imagens.map((i: any) => i.url).sort()).toEqual([
      "/produtos-migrados/abc123.jpg",
      "https://old.example.com/b.jpg",
    ]);

    const invalid = await validateAndPreview(db, {
      file: [
        "sku;slug;nome;preco;category_slug;imagens",
        `RELBAD-${RUN};relbad-${RUN};[DEMO] Ruim;10.00;rifles-de-airsoft;//evil.example/x.jpg`,
      ].join("\n"),
      filename: "import.csv",
      mime: "text/csv",
    });
    expect(invalid.invalid).toBe(1);
    expect(invalid.errors.some((e) => e.code === "invalid_images")).toBe(true);
  });

  it("produto com matriz (resolvido por slug): coluna imagens presente e vazia limpa as imagens", async () => {
    const sku = `MAT-${RUN}`;
    const slug = `mat-${RUN}`;
    const variacoes = JSON.stringify([
      { sku: `MATV-${RUN}`, nome: "V1", atributos: { pa_cor: "preto" }, preco: "20.00", estoque: "0" },
    ]).replace(/"/g, '""');
    const header = "sku;slug;nome;preco;category_slug;variacoes;imagens";
    const first = await previewApply([
      header,
      `${sku};${slug};[DEMO] Matriz;20.00;rifles-de-airsoft;"${variacoes}";https://old.example.com/m.jpg`,
    ].join("\n"));
    expect(first.applied.created).toBe(1);

    const second = await previewApply([
      header,
      `${sku};${slug};[DEMO] Matriz;20.00;rifles-de-airsoft;"${variacoes}";`,
    ].join("\n"));
    expect(second.applied.updated).toBe(1);

    const [p] = await db.select().from(schema.products).where(eq(schema.products.slug, slug)).limit(1);
    const imagens = await db.select().from(schema.productImages).where(eq(schema.productImages.productId, p.id));
    expect(imagens.length).toBe(0);
  });
});
