// language: TS, file: apps/api/src/services/abandoned-cart.test.ts, target: vitest + PGlite
// CAR-06: lembrete 1h/24h só com conta + consentimento de newsletter, com
// carimbo anti-reenvio; sem chave de e-mail nada é carimbado.
import { describe, it, expect, beforeAll, beforeEach, vi, afterEach } from "vitest";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, schema } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { runAbandonedCartReminders } from "./abandoned-cart.js";

let db: any;
const RUN = `${Date.now()}`;
const CONFIG: any = { RESEND_API_KEY: "test-key", STORE_URL: "http://localhost:3000", MAIL_FROM: "loja@t.local" };

async function clearTables() {
  await db.execute(`DELETE FROM "notifications"`).catch(() => {});
  await db.execute(`DELETE FROM "cart_items"`).catch(() => {});
  await db.execute(`DELETE FROM "carts"`).catch(() => {});
  await db.execute(`DELETE FROM "newsletter_subscribers"`).catch(() => {});
  await db.execute(`DELETE FROM "product_variants"`).catch(() => {});
  await db.execute(`DELETE FROM "products"`).catch(() => {});
  await db.execute(`DELETE FROM "customers"`).catch(() => {});
  await db.execute(`DELETE FROM "categories"`).catch(() => {});
}

async function seedCart(opts: { email: string; consent: boolean; ageMs: number }) {
  const [cat] = await db
    .insert(schema.categories)
    .values({ name: `Cat Abandono ${RUN}`, slug: `cat-abandono-${RUN}-${crypto.randomUUID().slice(0, 6)}`, ageRestricted: false, active: true })
    .returning();
  const [prod] = await db
    .insert(schema.products)
    .values({ name: "Produto Abandonado", slug: `prod-abandono-${crypto.randomUUID().slice(0, 8)}`, categoryId: cat.id, published: true, condicao: "novo" })
    .returning();
  const [variant] = await db
    .insert(schema.productVariants)
    .values({ productId: prod.id, sku: `AB-${crypto.randomUUID().slice(0, 8)}`, name: "Unico", priceCents: 5000, active: true })
    .returning();
  const [customer] = await db
    .insert(schema.customers)
    .values({ name: "Cliente Abandono", email: opts.email })
    .returning();
  if (opts.consent) {
    await db.insert(schema.newsletterSubscribers).values({ email: opts.email, source: "teste", consent: true });
  }
  const updatedAt = new Date(Date.now() - opts.ageMs);
  const [cart] = await db
    .insert(schema.carts)
    .values({ customerId: customer.id, updatedAt })
    .returning();
  await db.insert(schema.cartItems).values({ cartId: cart.id, variantId: variant.id, quantity: 2 });
  return { cart, customer };
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

beforeEach(async () => {
  await clearTables();
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200 })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("lembrete de carrinho abandonado (CAR-06)", () => {
  it("1h: envia uma vez com consentimento e carimba; segunda varredura não reenvia", async () => {
    const { cart } = await seedCart({ email: `c1-${RUN}@t.local`, consent: true, ageMs: 2 * 3600_000 });
    const first = await runAbandonedCartReminders(db, CONFIG);
    expect(first).toEqual({ sent1h: 1, sent24h: 0 });
    const [after] = await db.select().from(schema.carts).where(eq(schema.carts.id, cart.id));
    expect(after.reminder1hAt).toBeTruthy();

    const second = await runAbandonedCartReminders(db, CONFIG);
    expect(second).toEqual({ sent1h: 0, sent24h: 0 });
  });

  it("24h: carrinho antigo recebe o lembrete de 24h", async () => {
    await seedCart({ email: `c24-${RUN}@t.local`, consent: true, ageMs: 30 * 3600_000 });
    const result = await runAbandonedCartReminders(db, CONFIG);
    expect(result).toEqual({ sent1h: 0, sent24h: 1 });
  });

  it("sem consentimento de newsletter não envia nem carimba", async () => {
    const { cart } = await seedCart({ email: `noconsent-${RUN}@t.local`, consent: false, ageMs: 3 * 3600_000 });
    const result = await runAbandonedCartReminders(db, CONFIG);
    expect(result).toEqual({ sent1h: 0, sent24h: 0 });
    const [after] = await db.select().from(schema.carts).where(eq(schema.carts.id, cart.id));
    expect(after.reminder1hAt).toBeFalsy();
  });

  it("sem chave de e-mail configurada nada é enviado nem carimbado", async () => {
    const { cart } = await seedCart({ email: `nokey-${RUN}@t.local`, consent: true, ageMs: 2 * 3600_000 });
    const result = await runAbandonedCartReminders(db, {} as any);
    expect(result).toEqual({ sent1h: 0, sent24h: 0 });
    const [after] = await db.select().from(schema.carts).where(eq(schema.carts.id, cart.id));
    expect(after.reminder1hAt).toBeFalsy();
  });
});
