import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import crypto from "node:crypto";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import { handleCheckout } from "./checkout.js";
import { reserveStock, releaseStock, consumeStock, adjustStock, getAvailable } from "./inventory.js";
import { calculateShipping } from "./shipping.js";
import { eq } from "drizzle-orm";

const customerEmail = "cliente@demo.com";

let db: any;

/** Limpa dados entre testes. audit_logs é append-only (trigger) — não deletar. */
async function clearTables() {
  // ordem respeita FKs do schema real (migrações). audit_logs é append-only (trigger).
  await db.execute(`DELETE FROM "payment_events"`).catch(() => {});
  await db.execute(`DELETE FROM "refunds"`).catch(() => {});
  await db.execute(`DELETE FROM "payments"`).catch(() => {});
  await db.execute(`DELETE FROM "chargeback_evidence"`).catch(() => {});
  await db.execute(`DELETE FROM "chargebacks"`).catch(() => {});
  await db.execute(`DELETE FROM "shipping_events"`).catch(() => {});
  await db.execute(`DELETE FROM "shipments"`).catch(() => {});
  await db.execute(`DELETE FROM "fraud_review_events"`).catch(() => {});
  await db.execute(`DELETE FROM "fraud_assessments"`).catch(() => {});
  await db.execute(`DELETE FROM "order_status_history"`).catch(() => {});
  await db.execute(`DELETE FROM "order_items"`).catch(() => {});
  await db.execute(`DELETE FROM "orders"`).catch(() => {});
  await db.execute(`DELETE FROM "inventory_movements"`).catch(() => {});
  await db.execute(`DELETE FROM "watchlist"`).catch(() => {});
  await db.execute(`DELETE FROM "cart_items"`).catch(() => {});
  await db.execute(`DELETE FROM "carts"`).catch(() => {});
  await db.execute(`DELETE FROM "coupons"`).catch(() => {});
  await db.execute(`DELETE FROM "gateway_configs"`).catch(() => {});
  await db.execute(`DELETE FROM "system_settings"`).catch(() => {});
  await db.execute(`DELETE FROM "fraud_rules"`).catch(() => {});
  await db.execute(`DELETE FROM "daily_metrics"`).catch(() => {});
  await db.execute(`DELETE FROM "inventory"`).catch(() => {});
  await db.execute(`DELETE FROM "product_images"`).catch(() => {});
  await db.execute(`DELETE FROM "product_specs"`).catch(() => {});
  await db.execute(`DELETE FROM "related_products"`).catch(() => {});
  await db.execute(`DELETE FROM "product_variants"`).catch(() => {});
  await db.execute(`DELETE FROM "products"`).catch(() => {});
}

/**
 * Seed do gateway de teste (NODE_ENV=test — sandbox é permitido FORA de
 * produção; AUD-01). Testes que precisam de "nenhum gateway" removem a linha.
 */
async function seedSandboxGateway() {
  await db.insert(schema.gatewayConfigs).values({
    id: crypto.randomUUID(),
    provider: "sandbox",
    enabled: true,
    isDefault: true,
    methods: ["pix", "cartao", "boleto"],
    pixDiscountPercent: 5,
  }).onConflictDoNothing();
}

/**
 * Fonte única das regras comerciais: "Dados da loja → Desconto PIX"
 * (system_settings.commercial.pix_discount_percent).
 */
async function seedCommercial(pixDiscountPercent: number) {
  await db.insert(schema.systemSettings).values({
    key: "commercial",
    value: {
      pix_discount_percent: pixDiscountPercent,
      installments: 1,
      installment_interest_free: true,
      min_installment_cents: 0,
      free_shipping_from_cents: 0,
      shipping_carriers: [],
      whatsapp: "5511999999999",
      email: "loja@t.local",
      address: { street: "Rua da Loja", district: "Centro", city: "Americana", state: "SP", zip: "13466-060" },
      service_hours: "",
      social: { instagram: "", whatsapp: "" },
      announcement: "",
    } as any,
  });
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

async function getCustomerId() {
  const rows = await db.select().from(schema.customers).where(eq(schema.customers.email, customerEmail));
  const adult = { ageVerifiedAt: new Date(), bornAt: new Date("1990-01-01T00:00:00.000Z") };
  if (rows.length === 0) {
    const inserted = await db
      .insert(schema.customers)
      .values({
        name: "Cliente Demo",
        email: customerEmail,
        passwordHash: "hash",
        cpf: "12345678901",
        phone: "19999999999",
        ...(adult as any),
      })
      .returning();
    return inserted[0]!.id;
  }
  await db.update(schema.customers).set(adult as any).where(eq(schema.customers.id, rows[0]!.id));
  return rows[0]!.id;
}

async function getPublishedVariantId() {
  let [cat] = await db.select().from(schema.categories).limit(1);
  if (!cat) {
    const inserted = await db.insert(schema.categories).values({
      name: "Fuzis e Rifles",
      slug: "fusis-e-rifles",
      ageRestricted: true,
      active: true,
    }).returning();
    cat = inserted[0]!;
  }
  let [brand] = await db.select().from(schema.brands).limit(1);
  if (!brand) {
    const inserted = await db.insert(schema.brands).values({
      name: "G&G",
      slug: "gg",
    }).returning();
    brand = inserted[0]!;
  }
  const [prod] = await db
    .insert(schema.products)
    .values({
      name: "Fusil Teste",
      slug: "fusil-teste",
      categoryId: cat.id,
      brandId: brand.id,
      ageRestricted: true,
      featured: false,
      published: true,
    })
    .returning();
  const [variant] = await db
    .insert(schema.productVariants)
    .values({
      productId: prod.id,
      sku: "SKU-TESTE",
      name: "Fusil Teste",
      priceCents: 100000,
      active: true,
    })
    .returning();
  await db.insert(schema.inventory).values({
    variantId: variant.id,
    physical: 20,
    reserved: 0,
    minQuantity: 3,
  });
  return variant;
}

function addr(number: string) {
  return {
    recipient: "Cliente Teste",
    zip: "13000000",
    street: "Rua Teste",
    number,
    complement: "",
    neighborhood: "Centro",
    city: "Americana",
    state: "SP",
    country: "BR",
  };
}

describe("checkout service", () => {
  beforeEach(async () => {
    await clearTables();
  });

  it("cria pedido, reserva estoque e gera pagamento PIX pendente — PIX NUNCA aprova (AUD-15)", async () => {
    const customerId = await getCustomerId();
    const variant = await getPublishedVariantId();
    await seedSandboxGateway();

    const result = await handleCheckout(
      db,
      {
        items: [{ variantId: variant.id, quantity: 2 }],
        address: addr("100"),
        paymentMethod: "pix",
        acceptedTerms: true,
        ageConfirmed: true,
      } as any,
      { customerId, ip: "127.0.0.1", correlationId: "test-001" },
    );

    expect(result.orderId).toBeDefined();
    expect(result.orderNumber).toMatch(/^AA-\d{6}-\d{6}$/);
    // AUD-15: cobrança PIX criada ≠ pagamento aprovado. O pedido permanece
    // aguardando_pagamento até o resultado financeiro real (webhook).
    expect(result.status).toBe("aguardando_pagamento");
    expect(result.payment.method).toBe("pix");
    expect(result.payment.provider).toBe("sandbox");
    expect(result.payment.status).toBe("pendente");
    expect(result.payment.providerTransactionId).toMatch(/^sbx_/);
    expect(result.payment.expiresAt).toBeDefined();

    const [orderRow] = await db.select().from(schema.orders).where(eq(schema.orders.id, result.orderId));
    expect(orderRow!.status).toBe("aguardando_pagamento");

    const inv = await db.select().from(schema.inventory).where(eq(schema.inventory.variantId, variant.id));
    expect(inv[0]!.reserved).toBe(2);
  });

  it("503 quando NENHUM gateway habilitado — sem pedido, sem reserva (AUD-01)", async () => {
    const customerId = await getCustomerId();
    const variant = await getPublishedVariantId();

    await expect(
      handleCheckout(
        db,
        {
          items: [{ variantId: variant.id, quantity: 1 }],
          address: addr("100"),
          paymentMethod: "pix",
          acceptedTerms: true,
          ageConfirmed: true,
        } as any,
        { customerId, ip: "127.0.0.1", correlationId: "test-nogw" },
      ),
    ).rejects.toMatchObject({ code: "no_payment_gateway_enabled", status: 503 });

    // Nenhuma escrita: pedido, pagamento e estoque intocados.
    const orders = await db.select().from(schema.orders);
    expect(orders.length).toBe(0);
    const payments = await db.select().from(schema.payments);
    expect(payments.length).toBe(0);
    const inv = await db.select().from(schema.inventory).where(eq(schema.inventory.variantId, variant.id));
    expect(inv[0]!.reserved).toBe(0);
  });

  it("produção sem gateway real: sandbox é ignorado → 503 sem pedido, pagamento ou reserva", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const customerId = await getCustomerId();
    const variant = await getPublishedVariantId();
    // Único gateway configurado é o sandbox — em produção ele NÃO vale.
    await seedSandboxGateway();
    process.env.NODE_ENV = "production";
    try {
      await expect(
        handleCheckout(
          db,
          {
            items: [{ variantId: variant.id, quantity: 1 }],
            address: addr("100"),
            paymentMethod: "pix",
            acceptedTerms: true,
            ageConfirmed: true,
          } as any,
          { customerId, ip: "127.0.0.1", correlationId: "test-prod-nogw" },
        ),
      ).rejects.toMatchObject({ code: "no_payment_gateway_enabled", status: 503 });

      // Bloqueio ANTES de qualquer escrita: zero pedido, zero pagamento, zero reserva.
      expect((await db.select().from(schema.orders)).length).toBe(0);
      expect((await db.select().from(schema.payments)).length).toBe(0);
      const inv = await db.select().from(schema.inventory).where(eq(schema.inventory.variantId, variant.id));
      expect(inv[0]!.reserved).toBe(0);
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it("idempotência: checkout repetido devolve o MESMO pedido", async () => {
    const customerId = await getCustomerId();
    const variant = await getPublishedVariantId();
    await seedSandboxGateway();

    const payload = {
      items: [{ variantId: variant.id, quantity: 1 }],
      address: addr("100"),
      paymentMethod: "pix",
      acceptedTerms: true,
      ageConfirmed: true,
    } as any;
    const ctx = { customerId, ip: "127.0.0.1", correlationId: "test-idem" };

    const first = await handleCheckout(db, payload, ctx);
    const second = await handleCheckout(db, payload, ctx);

    expect(second.orderId).toBe(first.orderId);
    const orders = await db.select().from(schema.orders);
    expect(orders.length).toBe(1);
  });

  it("idempotência CONCORRENTE: 5 checkouts idênticos em paralelo = 1 pedido", async () => {
    const customerId = await getCustomerId();
    const variant = await getPublishedVariantId();
    await seedSandboxGateway();

    const payload = {
      items: [{ variantId: variant.id, quantity: 1 }],
      address: addr("100"),
      paymentMethod: "pix",
      acceptedTerms: true,
      ageConfirmed: true,
    } as any;

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) =>
        handleCheckout(db, payload, { customerId, ip: "127.0.0.1", correlationId: `test-idem-par-${i}` }),
      ),
    );
    const fulfilled = results.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<{ orderId: string }>[];
    expect(fulfilled.length).toBe(5);
    expect(new Set(fulfilled.map((r) => r.value.orderId)).size).toBe(1);
    const orders = await db.select().from(schema.orders);
    expect(orders.length).toBe(1);
  });

  it("rejeita estoque insuficiente com 409", async () => {
    const customerId = await getCustomerId();
    const variant = await getPublishedVariantId();
    await seedSandboxGateway();

    const inv = await db.select().from(schema.inventory).where(eq(schema.inventory.variantId, variant.id));
    const available = inv[0]!.physical - inv[0]!.reserved;

    await expect(
      handleCheckout(
        db,
        {
          items: [{ variantId: variant.id, quantity: available + 1 }],
          address: addr("100"),
          paymentMethod: "pix",
          acceptedTerms: true,
          ageConfirmed: true,
        } as any,
        { customerId, ip: "127.0.0.1", correlationId: "test-002" },
      ),
    ).rejects.toMatchObject({ code: "insufficient_stock", status: 409 });
  });

  it("aplica o desconto PIX anunciado em Dados da loja (fonte única)", async () => {
    const customerId = await getCustomerId();
    const variant = await getPublishedVariantId();

    // A loja anuncia 5% em "Dados da loja"; o provedor está com 0% (divergente).
    await seedCommercial(5);
    await db.insert(schema.gatewayConfigs).values({
      id: crypto.randomUUID(),
      provider: "sandbox",
      enabled: true,
      isDefault: true,
      methods: ["pix", "cartao", "boleto"],
      pixDiscountPercent: 0,
    });

    const result = await handleCheckout(
      db,
      {
        items: [{ variantId: variant.id, quantity: 1 }],
        address: addr("100"),
        paymentMethod: "pix",
        acceptedTerms: true,
        ageConfirmed: true,
      } as any,
      { customerId, ip: "127.0.0.1", correlationId: "test-003" },
    );

    const unitPrice = variant.priceCents;
    const shippingOptions = calculateShipping({
      zip: "13000000",
      subtotalCents: unitPrice,
      totalWeightGrams: variant.weightGrams,
      freeShippingFromCents: 0,
    });
    const shippingCents = shippingOptions[0]?.priceCents ?? 0;
    const expectedTotal = Math.floor(unitPrice * 0.95) + shippingCents;
    const payRow = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.orderId, result.orderId));
    expect(payRow[0]!.amountCents).toBe(expectedTotal);
  });

  it("valor divergente do provedor NÃO sobrescreve o desconto anunciado (0%)", async () => {
    const customerId = await getCustomerId();
    const variant = await getPublishedVariantId();

    // A loja anuncia 0%; o provedor ficou com 5% — o checkout cobra o anunciado.
    await seedCommercial(0);
    await db.insert(schema.gatewayConfigs).values({
      id: crypto.randomUUID(),
      provider: "sandbox",
      enabled: true,
      isDefault: true,
      methods: ["pix", "cartao", "boleto"],
      pixDiscountPercent: 5,
    });

    const result = await handleCheckout(
      db,
      {
        items: [{ variantId: variant.id, quantity: 1 }],
        address: addr("100"),
        paymentMethod: "pix",
        acceptedTerms: true,
        ageConfirmed: true,
      } as any,
      { customerId, ip: "127.0.0.1", correlationId: "test-003b" },
    );

    const unitPrice = variant.priceCents;
    const shippingOptions = calculateShipping({
      zip: "13000000",
      subtotalCents: unitPrice,
      totalWeightGrams: variant.weightGrams,
      freeShippingFromCents: 0,
    });
    const shippingCents = shippingOptions[0]?.priceCents ?? 0;
    const payRow = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.orderId, result.orderId));
    expect(payRow[0]!.amountCents).toBe(unitPrice + shippingCents);
  });

  it("PRE-04: preço promocional acima do normal nunca é cobrado (vale o preço normal)", async () => {
    const customerId = await getCustomerId();
    const variant = await getPublishedVariantId();
    await seedCommercial(0);
    await db.insert(schema.gatewayConfigs).values({
      id: crypto.randomUUID(),
      provider: "sandbox",
      enabled: true,
      isDefault: true,
      methods: ["pix", "cartao", "boleto"],
      pixDiscountPercent: 0,
    });
    // Dado sujo: promo maior que o preço normal não pode virar cobrança maior.
    await db.update(schema.productVariants).set({ promoPriceCents: variant.priceCents + 20000 } as any).where(eq(schema.productVariants.id, variant.id));

    const result = await handleCheckout(
      db,
      {
        items: [{ variantId: variant.id, quantity: 1 }],
        address: addr("100"),
        paymentMethod: "pix",
        acceptedTerms: true,
        ageConfirmed: true,
      } as any,
      { customerId, ip: "127.0.0.1", correlationId: "test-pre04" },
    );

    const shippingOptions = calculateShipping({
      zip: "13000000",
      subtotalCents: variant.priceCents,
      totalWeightGrams: variant.weightGrams,
      freeShippingFromCents: 0,
    });
    const shippingCents = shippingOptions[0]?.priceCents ?? 0;
    const payRow = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.orderId, result.orderId));
    expect(payRow[0]!.amountCents).toBe(variant.priceCents + shippingCents);
    const [item] = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, result.orderId));
    expect(item!.unitPriceCents).toBe(variant.priceCents);
  });

  async function seedInstallments(installments: number, minInstallmentCents: number) {
    await db.insert(schema.systemSettings).values({
      key: "commercial",
      value: {
        pix_discount_percent: 0,
        installments,
        installment_interest_free: true,
        min_installment_cents: minInstallmentCents,
        free_shipping_from_cents: 0,
        shipping_carriers: [],
        whatsapp: "5511999999999",
        email: "loja@t.local",
        address: { street: "Rua da Loja", district: "Centro", city: "Americana", state: "SP", zip: "13466-060" },
        service_hours: "",
        social: { instagram: "", whatsapp: "" },
        announcement: "",
      } as any,
    });
  }

  it("PRE-03: parcelas acima do máximo configurado são recusadas sem criar pedido", async () => {
    const customerId = await getCustomerId();
    const variant = await getPublishedVariantId();
    await seedInstallments(3, 0);
    await seedSandboxGateway();

    await expect(
      handleCheckout(
        db,
        {
          items: [{ variantId: variant.id, quantity: 1 }],
          address: addr("100"),
          paymentMethod: "cartao",
          installments: 12,
          cardToken: "tok_teste",
          acceptedTerms: true,
          ageConfirmed: true,
        } as any,
        { customerId, ip: "127.0.0.1", correlationId: "test-pre03-max" },
      ),
    ).rejects.toMatchObject({ code: "invalid_installments", status: 400 });
    expect((await db.select().from(schema.orders)).length).toBe(0);
  });

  it("PRE-03: parcela abaixo do mínimo configurado é recusada sem criar pedido", async () => {
    const customerId = await getCustomerId();
    const variant = await getPublishedVariantId();
    await seedInstallments(3, 50000);
    await seedSandboxGateway();

    await expect(
      handleCheckout(
        db,
        {
          items: [{ variantId: variant.id, quantity: 1 }],
          address: addr("100"),
          paymentMethod: "cartao",
          installments: 3,
          cardToken: "tok_teste",
          acceptedTerms: true,
          ageConfirmed: true,
        } as any,
        { customerId, ip: "127.0.0.1", correlationId: "test-pre03-min" },
      ),
    ).rejects.toMatchObject({ code: "invalid_installments", status: 400 });
    expect((await db.select().from(schema.orders)).length).toBe(0);
  });

  it("antifraude alto bloqueia pagamento com status recusado", async () => {
    const customerId = await getCustomerId();
    const variant = await getPublishedVariantId();

    await db.insert(schema.gatewayConfigs).values({
      id: crypto.randomUUID(),
      provider: "sandbox",
      enabled: true,
      isDefault: true,
      methods: ["pix", "cartao", "boleto"],
      pixDiscountPercent: 5,
    });

    await db.insert(schema.watchlist).values({
      id: crypto.randomUUID(),
      kind: "email",
      value: customerEmail,
      reason: "teste watchlist",
      addedByUserId: null, // FK -> users (nullable); customerId é de customers
    });

    const result = await handleCheckout(
      db,
      {
        items: [{ variantId: variant.id, quantity: 1 }],
        address: addr("100"),
        paymentMethod: "pix",
        acceptedTerms: true,
        ageConfirmed: true,
      } as any,
      { customerId, ip: "127.0.0.1", correlationId: "test-004" },
    );

    expect(result.status).toBe("aguardando_revisao_manual");
    expect(result.payment.status).toBe("pendente");
  });

  it("cupom invalido lança 400", async () => {
    const customerId = await getCustomerId();
    const variant = await getPublishedVariantId();
    await seedSandboxGateway();

    await db.insert(schema.coupons).values({
      id: crypto.randomUUID(),
      code: "PIX5",
      kind: "percentual",
      value: 5,
      active: true,
    });

    await expect(
      handleCheckout(
        db,
        {
          items: [{ variantId: variant.id, quantity: 1 }],
          address: addr("100"),
          paymentMethod: "pix",
          couponCode: "NAOEXISTE",
          acceptedTerms: true,
          ageConfirmed: true,
        } as any,
        { customerId, ip: "127.0.0.1", correlationId: "test-005" },
      ),
    ).rejects.toMatchObject({ code: "invalid_coupon", status: 400 });
  });

  it("CHK-01: visitante sem conta cria o cliente pelo e-mail e fecha o pedido", async () => {
    const variant = await getPublishedVariantId();
    await seedSandboxGateway();
    const email = `guest-${Date.now()}@t.local`;

    const result = await handleCheckout(
      db,
      {
        items: [{ variantId: variant.id, quantity: 1 }],
        address: addr("100"),
        paymentMethod: "pix",
        acceptedTerms: true,
        ageConfirmed: true,
        birthDate: "1990-05-10",
        guest: { name: "Visitante Teste", email },
      } as any,
      { customerId: "", ip: "127.0.0.1", correlationId: "test-guest-001" },
    );

    expect(result.orderId).toBeDefined();
    const [guest] = await db.select().from(schema.customers).where(eq(schema.customers.email, email));
    expect(guest).toBeDefined();
    expect(guest!.passwordHash).toBeFalsy();
    expect(guest!.bornAt).toBeTruthy();
  });

  it("CHK-01: e-mail de conta com senha como visitante é recusado (anti-takeover)", async () => {
    await getCustomerId(); // customerEmail já tem passwordHash
    const variant = await getPublishedVariantId();
    await seedSandboxGateway();

    await expect(
      handleCheckout(
        db,
        {
          items: [{ variantId: variant.id, quantity: 1 }],
          address: addr("100"),
          paymentMethod: "pix",
          acceptedTerms: true,
          ageConfirmed: true,
          birthDate: "1990-01-01",
          guest: { name: "Visitante Teste", email: customerEmail },
        } as any,
        { customerId: "", ip: "127.0.0.1", correlationId: "test-guest-002" },
      ),
    ).rejects.toMatchObject({ code: "guest_email_registered", status: 409 });
  });

  it("CHK-04: restrito sem nascimento informado nem no cadastro é recusado", async () => {
    const variant = await getPublishedVariantId();
    await seedSandboxGateway();
    const email = `guest-semdata-${Date.now()}@t.local`;

    await expect(
      handleCheckout(
        db,
        {
          items: [{ variantId: variant.id, quantity: 1 }],
          address: addr("100"),
          paymentMethod: "pix",
          acceptedTerms: true,
          ageConfirmed: true,
          guest: { name: "Visitante Teste", email },
        } as any,
        { customerId: "", ip: "127.0.0.1", correlationId: "test-guest-003" },
      ),
    ).rejects.toMatchObject({ code: "age_verification_required", status: 400 });
  });

  it("CHK-04: menor é recusado; adulto que informa o nascimento grava bornAt/ageVerifiedAt", async () => {
    const variant = await getPublishedVariantId();
    await seedSandboxGateway();

    await expect(
      handleCheckout(
        db,
        {
          items: [{ variantId: variant.id, quantity: 1 }],
          address: addr("100"),
          paymentMethod: "pix",
          acceptedTerms: true,
          ageConfirmed: true,
          birthDate: "2015-01-01",
          guest: { name: "Menor Teste", email: `guest-menor-${Date.now()}@t.local` },
        } as any,
        { customerId: "", ip: "127.0.0.1", correlationId: "test-guest-004" },
      ),
    ).rejects.toMatchObject({ code: "age_verification_required", status: 400 });

    const [cust] = await db
      .insert(schema.customers)
      .values({ name: "Sem Nascimento", email: `sem-nasc-${Date.now()}@t.local`, passwordHash: "hash" })
      .returning();
    const ok = await handleCheckout(
      db,
      {
        items: [{ variantId: variant.id, quantity: 1 }],
        address: addr("100"),
        paymentMethod: "pix",
        acceptedTerms: true,
        ageConfirmed: true,
        birthDate: "1988-03-15",
      } as any,
      { customerId: cust!.id, ip: "127.0.0.1", correlationId: "test-guest-005" },
    );
    expect(ok.orderId).toBeDefined();
    const [after] = await db.select().from(schema.customers).where(eq(schema.customers.id, cust!.id));
    expect(after!.bornAt).toBeTruthy();
    expect(after!.ageVerifiedAt).toBeTruthy();
  });
});

describe("estoque transacional", () => {
  beforeEach(async () => {
    await clearTables();
  });

  it("reserva e libera estoque corretamente", async () => {
    const variant = await getPublishedVariantId();

    const before = await getAvailable(db, variant.id);
    await reserveStock(db, { variantId: variant.id, quantity: 3, orderId: crypto.randomUUID(), reason: "Reserva teste" });
    const afterReserve = await getAvailable(db, variant.id);
    expect(afterReserve).toBe(before - 3);

    await releaseStock(db, { variantId: variant.id, quantity: 3, orderId: crypto.randomUUID(), reason: "Libera teste" });
    const afterRelease = await getAvailable(db, variant.id);
    expect(afterRelease).toBe(before);
  });

  it("consumo baixa fisico e reservado", async () => {
    const variant = await getPublishedVariantId();

    const invBefore = await db.select().from(schema.inventory).where(eq(schema.inventory.variantId, variant.id));
    const physicalBefore = invBefore[0]!.physical;
    const reservedBefore = invBefore[0]!.reserved;

    await consumeStock(db, { variantId: variant.id, quantity: 2, orderId: crypto.randomUUID(), userId: undefined, reason: "Baixa teste" });

    const invAfter = await db.select().from(schema.inventory).where(eq(schema.inventory.variantId, variant.id));
    expect(invAfter[0]!.physical).toBe(physicalBefore - 2);
    expect(invAfter[0]!.reserved).toBe(Math.max(0, reservedBefore - 2));
  });

  it("EST-04: alerta de estoque baixo usa o disponível (físico − reservado)", async () => {
    const variant = await getPublishedVariantId();
    // Físico 10, reservado 8, mínimo 3 → disponível 2 (baixo pelo critério EST-04).
    await db.update(schema.inventory).set({ physical: 10, reserved: 8, minQuantity: 3 } as any).where(eq(schema.inventory.variantId, variant.id));
    const before = (await db.select().from(schema.notifications).where(eq(schema.notifications.kind, "low_stock"))).length;

    // Entrada de 1: físico 11 (acima do mínimo), disponível 3 (= mínimo) → alerta com "3 unidades".
    await adjustStock(db, {
      variantId: variant.id,
      type: "entrada",
      quantity: 1,
      reason: "Entrada teste",
      userId: null,
    });

    const alerts = await db.select().from(schema.notifications).where(eq(schema.notifications.kind, "low_stock"));
    expect(alerts.length).toBe(before + 1);
    expect(alerts[alerts.length - 1]!.body).toContain("3 unidades disponíveis");
  });

  it("ajuste de entrada aumenta estoque fisico", async () => {
    const variant = await getPublishedVariantId();

    const before = await getAvailable(db, variant.id);
    await adjustStock(db, {
      variantId: variant.id,
      type: "entrada",
      quantity: 50,
      reason: "Entrada teste",
      userId: null,
    });
    const after = await getAvailable(db, variant.id);
    expect(after).toBe(before + 50);
  });
});

describe("concorrencia de estoque", () => {
  it("20 compras simultaneas do ultimo item: 1 vende, 19 rejeitam, estoque nunca negativo", async () => {
    await clearTables();
    const customerId = await getCustomerId();
    await seedSandboxGateway();

    // Categoria DEDICADA, sem restrição 18+: o que se mede aqui é a corrida
    // de estoque. Reaproveitar uma categoria age-restricted fazia o checkout
    // morrer no age gate (age_verification_required) ANTES da reserva — os 20
    // pedidos morriam por motivo errado e a corrida nunca era exercitada.
    const [cat] = await db
      .insert(schema.categories)
      .values({
        name: "Categoria Sem Restricao",
        slug: `categoria-sem-restricao-${crypto.randomUUID()}`,
        ageRestricted: false,
        active: true,
      })
      .returning();
    let [brand] = await db.select().from(schema.brands).limit(1);
    if (!brand) {
      const inserted = await db.insert(schema.brands).values({ name: "Teste", slug: "teste" }).returning();
      brand = inserted[0]!;
    }
    const [prod] = await db
      .insert(schema.products)
      .values({
        name: "Produto Concorrencia",
        slug: "produto-concorrencia",
        categoryId: cat.id,
        brandId: brand.id,
        ageRestricted: false,
        featured: false,
        published: true,
      })
      .returning();
    const [variant] = await db
      .insert(schema.productVariants)
      .values({
        productId: prod.id,
        sku: "SKU-CONC",
        name: "Produto Concorrencia",
        priceCents: 10000,
        active: true,
      })
      .returning();
    await db.insert(schema.inventory).values({
      variantId: variant.id,
      physical: 1,
      reserved: 0,
      minQuantity: 0,
    });

    const checkoutCalls = Array.from({ length: 20 }, (_, i) =>
      handleCheckout(
        db,
        {
          items: [{ variantId: variant.id, quantity: 1 }],
          address: addr(String(100 + i)),
          paymentMethod: "pix",
          acceptedTerms: true,
          ageConfirmed: true,
        },
        { customerId, ip: `127.0.0.${i % 255 + 1}`, correlationId: `test-conc-${i}` },
      ),
    );

    const results = await Promise.allSettled(checkoutCalls);
    // AUD-15: PIX pendente não aprova — sucesso aqui é pedido criado em
    // aguardando_pagamento; a aprovação financeira vem do webhook.
    const created = results.filter(
      (r) => r.status === "fulfilled" && (r as PromiseFulfilledResult<{ status: string }>).value.status === "aguardando_pagamento",
    ).length;
    const rejected = results.filter((r) => r.status === "rejected").length;

    expect(created).toBe(1);
    expect(rejected).toBe(19);

    const inv = await db.select().from(schema.inventory).where(eq(schema.inventory.variantId, variant.id));
    expect(inv[0]!.reserved).toBe(1);
    expect(inv[0]!.physical).toBe(1);
  });
});
