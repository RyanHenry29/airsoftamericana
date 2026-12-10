// language: TS, file: apps/api/src/routes/catalog-readiness.test.ts, target: vitest + PGlite
/**
 * CAT-02 — pronto para venda é calculado pelo sistema: produto incompleto
 * (sem foto, sem preço/SKU ou alguma variante ativa sem peso) não aparece
 * na vitrine pública nem abre página de produto; rascunho também não.
 * O painel continua vendo tudo (a prontidão é sinalizada lá).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer } from "../../index.js";
import { getDb, schema, type Db } from "../db/index.js";
import { migrate } from "../db/migrate.js";

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

let db: Db;
let app: Awaited<ReturnType<typeof createServer>>;

async function seedProduct(
  slug: string,
  opts: { weightGrams?: number; published?: boolean; withImage?: boolean } = {},
) {
  const [cat] = await db.select({ id: schema.categories.id }).from(schema.categories).limit(1);
  const [p] = await db
    .insert(schema.products)
    .values({
      name: `Produto ${slug}`,
      slug,
      shortDescription: "desc",
      description: "descricao completa do produto",
      categoryId: cat!.id,
      ageRestricted: false,
      featured: false,
      published: opts.published ?? true,
      condicao: "novo",
    } as any)
    .returning();
  await db.insert(schema.productVariants).values({
    productId: p!.id,
    sku: `SKU-${slug}`,
    name: "Padrao",
    priceCents: 10000,
    promoPriceCents: null,
    active: true,
    weightGrams: opts.weightGrams ?? 500,
  } as any);
  if (opts.withImage !== false) {
    await db.insert(schema.productImages).values({
      productId: p!.id,
      url: "https://example.invalid/x.webp",
      alt: "foto do produto",
      kind: "image",
      position: 0,
    } as any);
  }
  return p!;
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
  await db
    .insert(schema.categories)
    .values({ name: `[DEMO] cat-${RUN}`, slug: `cat-${RUN}`, description: "", ageRestricted: false, active: true, position: 0 } as any)
    .onConflictDoNothing({ target: schema.categories.slug } as any);
  app = await createServer();
  await app.ready();
});

afterAll(async () => {
  await app?.close();
});

describe("CAT-02 — vitrine só de produto pronto", () => {
  it("completo aparece na lista e a página abre", async () => {
    const slug = `completo-${RUN}`;
    await seedProduct(slug);
    const list = await app.inject({ method: "GET", url: `/api/store/products?q=${RUN}` });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().items.some((i: any) => i.slug === slug)).toBe(true);

    const detail = await app.inject({ method: "GET", url: `/api/store/products/${slug}` });
    expect(detail.statusCode, detail.body).toBe(200);
  });

  it("sem peso na variante ativa some da lista e a página responde 404", async () => {
    const slug = `sempeso-${RUN}`;
    await seedProduct(slug, { weightGrams: 0 });
    const list = await app.inject({ method: "GET", url: `/api/store/products?q=${RUN}` });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().items.some((i: any) => i.slug === slug)).toBe(false);

    const detail = await app.inject({ method: "GET", url: `/api/store/products/${slug}` });
    expect(detail.statusCode, detail.body).toBe(404);
  });

  it("sem foto some da lista e a página responde 404", async () => {
    const slug = `semfoto-${RUN}`;
    await seedProduct(slug, { withImage: false });
    const list = await app.inject({ method: "GET", url: `/api/store/products?q=${RUN}` });
    expect(list.json().items.some((i: any) => i.slug === slug)).toBe(false);

    const detail = await app.inject({ method: "GET", url: `/api/store/products/${slug}` });
    expect(detail.statusCode, detail.body).toBe(404);
  });

  it("rascunho (não publicado) não aparece nem abre, mesmo completo", async () => {
    const slug = `rascunho-${RUN}`;
    await seedProduct(slug, { published: false });
    const list = await app.inject({ method: "GET", url: `/api/store/products?q=${RUN}` });
    expect(list.json().items.some((i: any) => i.slug === slug)).toBe(false);

    const detail = await app.inject({ method: "GET", url: `/api/store/products/${slug}` });
    expect(detail.statusCode, detail.body).toBe(404);
  });
});
