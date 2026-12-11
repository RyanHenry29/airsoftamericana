import { eq, and, isNull, or, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";
import { audit } from "../lib/audit.js";

export interface CouponValidation {
  valid: boolean;
  discountCents: number;
  kind?: string;
  message?: string;
  couponId?: string;
}

export async function validateCoupon(
  db: Db,
  input: { code: string; subtotalCents: number },
): Promise<CouponValidation> {
  const code = input.code.trim().toUpperCase();
  const rows = await db.select().from(schema.coupons).where(eq(schema.coupons.code, code));
  const coupon = rows[0];
  if (!coupon) return { valid: false, discountCents: 0, message: "Cupom inválido" };
  if (!coupon.active) return { valid: false, discountCents: 0, message: "Cupom inativo" };
  const now = new Date();
  if (coupon.startsAt && now < coupon.startsAt) return { valid: false, discountCents: 0, message: "Cupom ainda não válido" };
  if (coupon.endsAt && now > coupon.endsAt) return { valid: false, discountCents: 0, message: "Cupom expirado" };
  if (coupon.minOrderCents > input.subtotalCents) {
    return { valid: false, discountCents: 0, message: `Pedido mínimo de R$ ${(coupon.minOrderCents / 100).toFixed(2)}` };
  }
  if (coupon.maxUses != null && coupon.usedCount >= coupon.maxUses) {
    return { valid: false, discountCents: 0, message: "Cupom esgotado" };
  }

  let discountCents = 0;
  if (coupon.kind === "percentual") {
    // Nunca desconta mais que o subtotal: cupom de 150% não pode virar
    // crédito nem zerar o frete por tabela.
    discountCents = Math.min(input.subtotalCents, Math.floor((input.subtotalCents * coupon.value) / 100));
  } else if (coupon.kind === "fixo") {
    discountCents = Math.min(coupon.value, input.subtotalCents);
  } else if (coupon.kind === "frete") {
    // desconto aplicado ao frete no checkout — aqui retorna 0 no subtotal
    discountCents = 0;
  }

  return { valid: true, discountCents, kind: coupon.kind, couponId: coupon.id };
}

/**
 * Incrementa o uso do cupom SE ainda houver limite. O limite é conferido no
 * próprio UPDATE (atômico, sob o lock da linha): dois checkouts simultâneos do
 * último uso não podem ambos incrementar. Devolve false quando o cupom
 * esgotou na corrida.
 */
export async function incrementCouponUsage(db: Db, couponId: string): Promise<boolean> {
  const rows = await db
    .update(schema.coupons)
    .set({ usedCount: sql`${schema.coupons.usedCount} + 1` })
    .where(
      and(
        eq(schema.coupons.id, couponId),
        or(isNull(schema.coupons.maxUses), sql`${schema.coupons.usedCount} < ${schema.coupons.maxUses}`),
      ),
    )
    .returning();
  if (rows.length === 0) return false;
  // Rastro do resgate em audit_logs (roda na transação do checkout quando
  // chamado de lá): quem lê o histórico vê o cupom sendo usado, não só criado.
  await audit(db, {
    action: "coupon.redeemed",
    entity: "coupons",
    entityId: couponId,
    after: { usedCountIncremented: true },
  });
  return true;
}

/**
 * Estorna UM uso do cupom (usedCount - 1, com piso em 0): o caminho de
 * cancelamento por recusa de pagamento, em que o incremento do checkout
 * aconteceu mas o pedido nunca foi pago. O piso é garantido no próprio
 * UPDATE (condição usedCount > 0 + GREATEST): estorno duplicado ou sobre
 * cupom nunca incrementado não deixa o contador negativo. Devolve false
 * quando não havia uso para estornar.
 */
export async function decrementCouponUsage(db: Db, couponId: string): Promise<boolean> {
  const rows = await db
    .update(schema.coupons)
    .set({ usedCount: sql`GREATEST(${schema.coupons.usedCount} - 1, 0)` })
    .where(and(eq(schema.coupons.id, couponId), sql`${schema.coupons.usedCount} > 0`))
    .returning();
  if (rows.length === 0) return false;
  await audit(db, {
    action: "coupon.restored",
    entity: "coupons",
    entityId: couponId,
    after: { usedCountDecremented: true },
  });
  return true;
}
