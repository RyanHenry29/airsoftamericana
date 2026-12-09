// language: TS, file: apps/api/src/services/coupons.test.ts, target: vitest + PGlite
// O limite de uso do cupom é garantido pelo UPDATE condicional (atômico), não
// por uma leitura anterior: dois resgates simultâneos do último uso não podem
// ambos incrementar.
import { describe, it, expect, beforeAll } from "vitest";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import { incrementCouponUsage, validateCoupon } from "./coupons.js";

let db: any;
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function seedCoupon(opts: { maxUses: number | null; usedCount?: number }) {
  const [coupon] = await db
    .insert(schema.coupons)
    .values({
      id: crypto.randomUUID(),
      code: `CUPOM-${RUN}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      kind: "percentual",
      value: 10,
      minOrderCents: 0,
      maxUses: opts.maxUses,
      usedCount: opts.usedCount ?? 0,
      active: true,
    } as any)
    .returning();
  return coupon!;
}

async function usedCount(id: string): Promise<number> {
  const [row] = await db.select().from(schema.coupons).where(eq(schema.coupons.id, id));
  return row!.usedCount;
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

describe("incrementCouponUsage", () => {
  it("não passa do limite: o segundo resgate devolve false e não incrementa", async () => {
    const coupon = await seedCoupon({ maxUses: 1 });
    expect(await incrementCouponUsage(db, coupon.id)).toBe(true);
    expect(await incrementCouponUsage(db, coupon.id)).toBe(false);
    expect(await usedCount(coupon.id)).toBe(1);
  });

  it("dois resgates simultâneos do último uso: exatamente um vence", async () => {
    const coupon = await seedCoupon({ maxUses: 1 });
    const results = await Promise.all([
      incrementCouponUsage(db, coupon.id),
      incrementCouponUsage(db, coupon.id),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await usedCount(coupon.id)).toBe(1);
  });

  it("sem limite (maxUses null): incrementa sempre", async () => {
    const coupon = await seedCoupon({ maxUses: null });
    expect(await incrementCouponUsage(db, coupon.id)).toBe(true);
    expect(await incrementCouponUsage(db, coupon.id)).toBe(true);
    expect(await usedCount(coupon.id)).toBe(2);
  });

  it("cupom já esgotado não incrementa", async () => {
    const coupon = await seedCoupon({ maxUses: 2, usedCount: 2 });
    expect(await incrementCouponUsage(db, coupon.id)).toBe(false);
    expect(await usedCount(coupon.id)).toBe(2);
  });
});

describe("validateCoupon", () => {
  async function seed(opts: Partial<{ kind: string; value: number; maxUses: number | null; usedCount: number; active: boolean; minOrderCents: number; startsAt: Date | null; endsAt: Date | null }>) {
    const [coupon] = await db
      .insert(schema.coupons)
      .values({
        id: crypto.randomUUID(),
        code: `VAL-${RUN}-${Math.random().toString(36).slice(2, 6)}`.toUpperCase(),
        kind: opts.kind ?? "percentual",
        value: opts.value ?? 10,
        minOrderCents: opts.minOrderCents ?? 0,
        maxUses: opts.maxUses ?? null,
        usedCount: opts.usedCount ?? 0,
        active: opts.active ?? true,
        startsAt: opts.startsAt ?? null,
        endsAt: opts.endsAt ?? null,
      } as any)
      .returning();
    return coupon!;
  }

  it("percentual nunca desconta mais que o subtotal (150% de 100 = 100, não 150)", async () => {
    const coupon = await seed({ kind: "percentual", value: 150 });
    const r = await validateCoupon(db, { code: coupon.code, subtotalCents: 10000 });
    expect(r.valid).toBe(true);
    expect(r.discountCents).toBe(10000);
  });

  it("fixo também não passa do subtotal", async () => {
    const coupon = await seed({ kind: "fixo", value: 50000 });
    const r = await validateCoupon(db, { code: coupon.code, subtotalCents: 10000 });
    expect(r.valid).toBe(true);
    expect(r.discountCents).toBe(10000);
  });

  it("recusa inativo, expirado, fora da janela e abaixo do mínimo", async () => {
    const inactive = await seed({ active: false });
    expect((await validateCoupon(db, { code: inactive.code, subtotalCents: 10000 })).message).toMatch(/inativo/i);

    const expired = await seed({ endsAt: new Date(Date.now() - 60_000) });
    expect((await validateCoupon(db, { code: expired.code, subtotalCents: 10000 })).message).toMatch(/expirado/i);

    const future = await seed({ startsAt: new Date(Date.now() + 60_000) });
    expect((await validateCoupon(db, { code: future.code, subtotalCents: 10000 })).message).toMatch(/ainda não válido/i);

    const minimum = await seed({ minOrderCents: 20000 });
    expect((await validateCoupon(db, { code: minimum.code, subtotalCents: 10000 })).message).toMatch(/mínimo/i);
  });

  it("código é normalizado (espaços/maiúsculas) e inexistente é inválido", async () => {
    const coupon = await seed({ value: 10 });
    const r = await validateCoupon(db, { code: `  ${coupon.code.toLowerCase()}  `, subtotalCents: 10000 });
    expect(r.valid).toBe(true);
    expect((await validateCoupon(db, { code: `NAO-EXISTE-${RUN}`, subtotalCents: 10000 })).valid).toBe(false);
  });
});
