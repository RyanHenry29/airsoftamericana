// language: TS, file: apps/api/src/services/checkout.ts, target: Fastify 5 + drizzle
import { eq, sql, and, gte, lt, count } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";
import { badRequest, conflict, notFound, serviceUnavailable } from "../lib/errors.js";
import { checkOrderVolume, nextOrderNumber, transitionOrder } from "./orders.js";
import { reserveStock } from "./inventory.js";
import { assessRisk, saveAssessment } from "./fraud.js";
import { validateCoupon, incrementCouponUsage } from "./coupons.js";
import { getCheapestOption, type ShippingOption } from "./shipping.js";
import { resolveShippingOptions } from "./shipping/quote.js";
import { getCommercialSettings, getFreeShippingFromCents } from "./settings.js";
import { resolveActiveAdapter, loadGatewayConfig, isSandboxProvider, type QueryPaymentResult } from "./payments/types.js";
import { initAdapters } from "./payments/index.js";
import { applyPendingEventsForPayment } from "./payments/webhook-events.js";
import { sha256, CredentialDecryptionError } from "../lib/crypto.js";
import { audit } from "../lib/audit.js";
import type { Config } from "../config.js";
import { notifyCustomerOrderStatus } from "./customer-notifications.js";
import type { CheckoutInput, OrderStatus, PaymentMethod, PaymentStatus } from "@airsoft/shared";

export interface CheckoutResult {
  orderId: string;
  orderNumber: string;
  status: OrderStatus;
  payment: {
    method: PaymentMethod;
    provider: string;
    status: PaymentStatus;
    payload?: string;
    expiresAt?: Date;
    providerTransactionId: string;
  };
}

const checkoutCache = new Map<string, { orderId: string; expiresAt: number }>();
const CHECKOUT_CACHE_MAX = 2000;

/** Reproduz a resposta de um checkout já processado (idempotência). */
async function replayCheckout(
  db: Db,
  orderId: string,
  input: CheckoutInput,
): Promise<CheckoutResult> {
  const rows = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId));
  const order = rows[0];
  if (!order) throw conflict("checkout_replay_missing", "Pedido de idempotência não encontrado");
  const payRows = await db.select().from(schema.payments).where(eq(schema.payments.orderId, order.id));
  const payment = payRows[0];
  return {
    orderId: order.id,
    orderNumber: order.number,
    status: order.status as OrderStatus,
    payment: payment
      ? {
          method: payment.method as PaymentMethod,
          provider: payment.provider,
          status: (payment.status === "aprovado"
            ? "aprovado"
            : payment.status === "recusado"
              ? "recusado"
              : payment.status === "autorizado"
                ? "autorizado"
                : "pendente") as PaymentStatus,
          payload: payment.payload ?? undefined,
          expiresAt: payment.expiresAt ?? undefined,
          providerTransactionId: payment.providerTransactionId ?? "",
        }
      : {
          method: input.paymentMethod as PaymentMethod,
          provider: "",
          status: "pendente" as PaymentStatus,
          providerTransactionId: "",
        },
  };
}

export async function handleCheckout(
  db: Db,
  input: CheckoutInput & { deviceFingerprint?: string; cardToken?: string; installments?: number },
  context: {
    customerId: string;
    ip?: string;
    correlationId?: string;
    /** Presente só na rota HTTP: habilita o e-mail "pedido recebido" (RAS-03). */
    config?: Config;
    /** Header Idempotency-Key da requisição (opcional; o fingerprint cobre retry). */
    idempotencyKey?: string;
  },
): Promise<CheckoutResult> {
  // ---- CHK-01: visitante resolve (ou cria) o cliente pelo e-mail ANTES do
  // hash/idempotência. E-mail de conta com senha exige login (anti-takeover).
  let customerId = context.customerId;
  if (!customerId) {
    const guest = input.guest;
    if (!guest) {
      throw badRequest("guest_required", "Informe nome e e-mail para finalizar como visitante, ou entre na sua conta.");
    }
    const guestEmail = guest.email.trim().toLowerCase();
    const [existingGuest] = await db.select().from(schema.customers).where(eq(schema.customers.email, guestEmail)).limit(1);
    if (existingGuest?.passwordHash) {
      throw conflict("guest_email_registered", "Este e-mail já tem conta. Entre para continuar a compra.");
    }
    if (existingGuest) {
      customerId = existingGuest.id;
      // Reuso de guest existente só PREENCHE vazios — nunca sobrescreve
      // nome/CPF/telefone já gravados (e-mail conhecido não pode plantar
      // dados na ficha de quem já comprou como visitante).
      await db
        .update(schema.customers)
        .set({
          name: existingGuest.name?.trim() ? existingGuest.name : guest.name,
          cpf: existingGuest.cpf ?? guest.cpf ?? null,
          phone: existingGuest.phone ?? guest.phone ?? null,
        })
        .where(eq(schema.customers.id, existingGuest.id));
    } else {
      try {
        const [created] = await db
          .insert(schema.customers)
          .values({ name: guest.name, email: guestEmail, cpf: guest.cpf ?? null, phone: guest.phone ?? null })
          .returning();
        customerId = created!.id;
      } catch {
        // Corrida: outro checkout criou o mesmo e-mail — relê e segue como visitante.
        const [again] = await db.select().from(schema.customers).where(eq(schema.customers.email, guestEmail)).limit(1);
        if (!again || again.passwordHash) {
          throw conflict("guest_email_registered", "Este e-mail já tem conta. Entre para continuar a compra.");
        }
        customerId = again.id;
      }
    }
  }

  // ---- Hash semântico do payload: TUDO que muda o significado financeiro
  // do pedido (ponto 3 da revisão): itens, método, endereço, cupom, serviço
  // de frete, parcelamento, notas. Sem componente temporal — é o payloadHash
  // comparado em toda reutilização de Idempotency-Key.
  const semanticHash = sha256(
    JSON.stringify({
      c: customerId,
      i: input.items,
      t: input.paymentMethod,
      a: input.address,
      cp: input.couponCode ?? null,
      sh: input.shippingService ?? null,
      ins: input.installments ?? null,
      n: input.customerNotes ?? null,
      bd: input.birthDate ?? null,
      g: input.guest?.email ?? null,
    }),
  );
  // Chave automática (sem header): fingerprint + janela de 5 min — retry
  // imediato deduplica; compra legítima do mesmo carrinho depois é NOVA.
  const fingerprint = sha256(semanticHash + Math.floor(Date.now() / (5 * 60 * 1000)));

  // ---- Idempotência do POST de checkout (AUD-15 / regra dura nº 4):
  // chave = header Idempotency-Key ou fingerprint. Persistida em
  // idempotency_keys com unique — dois checkouts idênticos concorrentes
  // resolvem para UM pedido, mesmo em múltiplas instâncias e após
  // reinicialização (o estado vive no banco, não em memória).
  const idemKey = `checkout:${customerId}:${context.idempotencyKey ?? fingerprint}`;
  const [existingIdem] = await db
    .select()
    .from(schema.idempotencyKeys)
    .where(eq(schema.idempotencyKeys.key, idemKey))
    .limit(1);
  if (existingIdem) {
    // Hash-compare em TODA reutilização: mesma chave + payload diferente = 409.
    if (existingIdem.payloadHash && existingIdem.payloadHash !== semanticHash) {
      throw conflict(
        "idempotency_key_reuse",
        "Idempotency-Key já utilizada com outro carrinho/payload.",
      );
    }
    if (existingIdem.result && typeof (existingIdem.result as { orderId?: string })?.orderId === "string") {
      return replayCheckout(db, (existingIdem.result as { orderId: string }).orderId, input);
    }
  }
  const cached = checkoutCache.get(fingerprint);
  if (cached) {
    if (cached.expiresAt > Date.now()) {
      return replayCheckout(db, cached.orderId, input);
    }
    // Expirado: expurga na leitura (a canônica é o banco; o cache só
    // deduplica o retry imediato) — sem isto o Map cresce sem limite.
    checkoutCache.delete(fingerprint);
  }

  // ---- Gateway ANTES de qualquer escrita (AUD-01): sem gateway válido o
  // checkout responde 503 e NÃO cria pedido, NÃO reserva estoque.
  await initAdapters(db);
  let adapter;
  try {
    adapter = await resolveActiveAdapter(db);
  } catch (error) {
    // Credencial ilegível é indisponibilidade, não falta de configuração.
    // O detalhe técnico fica na auditoria; o cliente vê a orientação.
    if (error instanceof CredentialDecryptionError) {
      throw serviceUnavailable(
        "gateway_unavailable",
        "Gateway indisponível no momento — tente novamente em instantes ou escolha outra forma de pagamento.",
      );
    }
    throw error;
  }
  if (!adapter || (process.env.NODE_ENV === "production" && isSandboxProvider(adapter.provider))) {
    throw serviceUnavailable(
      "no_payment_gateway_enabled",
      "Nenhum gateway de pagamento está habilitado — o checkout está temporariamente indisponível.",
    );
  }
  // Meio de pagamento que o gateway NÃO atende: recusa ANTES de criar
  // pedido/reservar estoque (depois disso a recusa vira pedido órfão).
  if (adapter.supportsMethod && !adapter.supportsMethod(input.paymentMethod)) {
    throw badRequest(
      "payment_method_unavailable",
      "Este meio de pagamento não está disponível no gateway configurado.",
    );
  }

  // Agregação explícita por variante ANTES de preço/estoque: linhas
  // duplicadas [{X,6},{X,6}] viram UMA linha de 12 no pedido e na reserva.
  // Sem agregar, a checagem de existência caía em 404 por acidente
  // (variants.length !== itens brutos) e o reserveStock idempotente por
  // (pedido, variante) ignoraria silenciosamente a 2ª linha.
  const aggregatedItems: { variantId: string; quantity: number }[] = [];
  const aggregatedByVariant = new Map<string, { variantId: string; quantity: number }>();
  for (const item of input.items) {
    const existing = aggregatedByVariant.get(item.variantId);
    if (existing) {
      existing.quantity += item.quantity;
    } else {
      const aggregated = { variantId: item.variantId, quantity: item.quantity };
      aggregatedByVariant.set(item.variantId, aggregated);
      aggregatedItems.push(aggregated);
    }
  }

  const variantIds = aggregatedItems.map((i) => i.variantId);
  const variants = await db.select().from(schema.productVariants).where(sql`${schema.productVariants.id} IN (${sql.join(variantIds.map((id) => sql`${id}`), sql`, `)})`);
  if (variants.length !== variantIds.length) throw notFound("Uma ou mais variantes não existem");

  const products = await db.select().from(schema.products).where(sql`${schema.products.id} IN (${sql.join([...new Set(variants.map((v) => v.productId))].map((id) => sql`${id}`), sql`, `)})`);
  const productMap = new Map(products.map((p) => [p.id, p]));
  const categoryIds = [...new Set(products.map((p) => p.categoryId).filter(Boolean))] as string[];
  const categories = categoryIds.length
    ? await db.select().from(schema.categories).where(sql`${schema.categories.id} IN (${sql.join(categoryIds.map((id) => sql`${id}`), sql`, `)})`)
    : [];
  const categoryMap = new Map(categories.map((c) => [c.id, c]));

  let subtotalCents = 0;
  let totalWeightGrams = 0;
  let requiresAgeGate = false;
  const snapshots: { variantId: string; sku: string; name: string; unitPriceCents: number; quantity: number }[] = [];

  for (const item of aggregatedItems) {
    const variant = variants.find((v) => v.id === item.variantId)!;
    const product = productMap.get(variant.productId)!;
    if (!product || !product.published) throw badRequest("product_unavailable", `Produto indisponível: ${product?.name ?? variant.name}`);
    if (!variant.active) throw badRequest("variant_inactive", `Variação indisponível: ${variant.name}`);
    if (product.ageRestricted || categoryMap.get(product.categoryId)?.ageRestricted) {
      requiresAgeGate = true;
    }
    // PRE-04: preço promocional nunca acima do normal — dado sujo (promo >
    // preço ou negativa) vale o preço normal, nunca uma cobrança maior.
    const unitPriceCents =
      variant.promoPriceCents != null && variant.promoPriceCents >= 0 && variant.promoPriceCents <= variant.priceCents
        ? variant.promoPriceCents
        : variant.priceCents;
    subtotalCents += unitPriceCents * item.quantity;
    totalWeightGrams += variant.weightGrams * item.quantity;
    snapshots.push({ variantId: variant.id, sku: variant.sku, name: variant.name, unitPriceCents, quantity: item.quantity });

    const availRows = await db.select().from(schema.inventory).where(eq(schema.inventory.variantId, variant.id));
    const avail = availRows[0] ? availRows[0].physical - availRows[0].reserved : 0;
    if (avail < item.quantity) {
      throw conflict("insufficient_stock", `Estoque insuficiente para ${variant.name}`, { available: avail, requested: item.quantity });
    }
  }

  let discountCents = 0;
  let couponId: string | undefined;
  if (input.couponCode) {
    const validation = await validateCoupon(db, { code: input.couponCode, subtotalCents });
    if (!validation.valid) throw badRequest("invalid_coupon", validation.message ?? "Cupom inválido");
    if (validation.kind === "frete") {
      discountCents = 0;
    } else {
      discountCents = validation.discountCents;
    }
    couponId = validation.couponId;
  }

  // Frete grátis: o limite vem do settings (banco), nunca do ambiente.
  const freeShippingFromCents = await getFreeShippingFromCents(db);
  const { options: shippingOptions } = await resolveShippingOptions(db, {
    zip: input.address.zip,
    subtotalCents,
    totalWeightGrams,
    freeShippingFromCents,
  });
  const shippingOption =
    shippingOptions.find((o) => o.service === input.shippingService) ??
    getCheapestOption(shippingOptions);
  let shippingCents = shippingOption.priceCents;
  if (input.couponCode) {
    const validation = await validateCoupon(db, { code: input.couponCode, subtotalCents });
    if (validation.valid && validation.kind === "frete") shippingCents = 0;
  }

  let amountCents = subtotalCents - discountCents + shippingCents;
  if (input.paymentMethod === "pix") {
    // FONTE ÚNICA do desconto PIX: "Dados da loja → Desconto PIX"
    // (system_settings.commercial.pix_discount_percent). O valor guardado por
    // provedor em gateway_configs.pixDiscountPercent é apenas ESPELHO do que
    // a vitrine anuncia — se divergirem, vale o anunciado, senão a loja
    // promete um desconto que o checkout não cobra.
    const commercial = await getCommercialSettings(db);
    const pct = Math.max(0, Math.min(100, Math.round(Number(commercial.pix_discount_percent) || 0)));
    if (pct > 0) {
      // Base PÓS-cupom: PIX sobre o subtotal cheio empilhava com cupom forte
      // e podia passar de 100% do subtotal (total zerado com frete grátis).
      const pixDiscount = Math.floor(((subtotalCents - discountCents) * pct) / 100);
      amountCents = subtotalCents - discountCents - pixDiscount + shippingCents;
    }
  }
  if (amountCents < 0) amountCents = 0;

  // PRE-03: parcelamento configurável é regra do servidor (PRI-02) — teto de
  // parcelas e parcela mínima vêm das Configurações, nunca da intenção do
  // cliente. Sem installments informado vale 1x (à vista) e nada muda.
  if (input.paymentMethod === "cartao" && input.installments != null) {
    const commercial = await getCommercialSettings(db);
    const maxInstallments = Math.max(1, Math.floor(Number(commercial.installments) || 1));
    const minInstallmentCents = Math.max(0, Math.floor(Number(commercial.min_installment_cents) || 0));
    if (!Number.isInteger(input.installments) || input.installments < 1 || input.installments > maxInstallments) {
      throw badRequest("invalid_installments", `Parcelamento disponível em até ${maxInstallments}x.`);
    }
    if (input.installments > 1 && minInstallmentCents > 0 && Math.ceil(amountCents / input.installments) < minInstallmentCents) {
      throw badRequest(
        "invalid_installments",
        `Parcela mínima de R$ ${(minInstallmentCents / 100).toFixed(2)} — escolha menos parcelas.`,
      );
    }
  }

  const volumeCheck = await checkOrderVolume(db, { customerId, totalCents: amountCents });
  if (!volumeCheck.allowed) {
    throw conflict("volume_exceeded", volumeCheck.reason ?? "Cota diária de pedidos excedida");
  }
  let requiresReview = volumeCheck.requiresReview;

  const orderId = crypto.randomUUID();
  const orderNumber = await nextOrderNumber(db);
  const day = new Date().toISOString().slice(0, 10);

  const customerRows = await db.select().from(schema.customers).where(eq(schema.customers.id, customerId));
  const customer = customerRows[0];
  if (!customer) throw notFound("Cliente não encontrado");

  if (requiresAgeGate) {
    const ageConfirmed = (input as { ageConfirmed?: boolean }).ageConfirmed === true;
    // CHK-04: nascimento informado agora no checkout vale como prova — valida
    // os 18+ e grava bornAt/ageVerifiedAt no cliente para as próximas compras.
    let bornAt = customer.bornAt ? new Date(customer.bornAt) : null;
    const informedBornAt = input.birthDate ? new Date(`${input.birthDate}T12:00:00Z`) : null;
    if (informedBornAt && !Number.isNaN(informedBornAt.getTime())) bornAt = informedBornAt;
    let isAdult = false;
    if (customer.ageVerifiedAt) {
      isAdult = true;
    } else if (bornAt) {
      const now = new Date();
      let age = now.getFullYear() - bornAt.getFullYear();
      const m = now.getMonth() - bornAt.getMonth();
      if (m < 0 || (m === 0 && now.getDate() < bornAt.getDate())) age--;
      isAdult = age >= 18;
      if (isAdult && informedBornAt) {
        await db.update(schema.customers).set({ bornAt: informedBornAt, ageVerifiedAt: new Date() }).where(eq(schema.customers.id, customerId));
      }
    }
    if (!isAdult || !ageConfirmed) {
      throw badRequest(
        "age_verification_required",
        "Este pedido contém itens com restrição 18+. Informe a data de nascimento e confirme que você tem 18 anos ou mais para continuar.",
      );
    }
  }

  // ---- Pedido + itens + reserva + chave de idempotência em UMA transação.
  // A chave com unique serializa checkouts idênticos concorrentes: quem
  // perder a corrida lê o orderId vencedor e reproduz a resposta.
  class CheckoutReplay extends Error {
    constructor() {
      super("checkout_replay");
    }
  }
  try {
    await db.transaction(async (tx) => {
      try {
        // result gravado na INSERÇÃO: perdedores da corrida (unique violation)
        // leem o orderId imediatamente — sem janela de null.
        await tx.insert(schema.idempotencyKeys).values({
          id: crypto.randomUUID(),
          key: idemKey,
          action: "checkout",
          payloadHash: semanticHash,
          result: { orderId },
        });
      } catch (e) {
        // drizzle embrulha: "Failed query: ..." com a causa original em .cause
        const chain: string[] = [];
        let cur: unknown = e;
        while (cur instanceof Error) {
          chain.push(cur.message);
          cur = (cur as { cause?: unknown }).cause;
        }
        if (chain.some((m) => /unique|duplicate/i.test(m))) throw new CheckoutReplay();
        throw e;
      }

      // Volume rechecado DENTRO da transação, logo antes do insert do
      // pedido: a leitura do início do checkout é TOCTOU contra o teto
      // global (outro checkout pode ter consumido a cota no intervalo).
      // Excedeu → mesmo conflict de antes, rollback total da transação.
      const volumeRecheck = await checkOrderVolume(tx as unknown as Db, { customerId, totalCents: amountCents });
      if (!volumeRecheck.allowed) {
        throw conflict("volume_exceeded", volumeRecheck.reason ?? "Cota diária de pedidos excedida");
      }
      requiresReview = volumeRecheck.requiresReview;

      await tx.insert(schema.orders).values({
        id: orderId,
        number: orderNumber,
        customerId,
        // AUD-15: o pedido NASCE aguardando_pagamento e SAI dele apenas pelo
        // resultado financeiro do provedor (ou decisão humana). A criação da
        // cobrança não é resultado.
        status: "aguardando_pagamento",
        subtotalCents,
        discountCents,
        shippingCents,
        totalCents: amountCents,
        couponCode: input.couponCode ?? null,
        paymentMethod: input.paymentMethod,
        addressJson: input.address as never,
        customerNotes: input.customerNotes ?? null,
        termsVersion: "1.0",
        termsAcceptedAt: new Date(),
        termsIp: context.ip ?? null,
        volumeDay: day,
        riskLevel: "baixo",
        riskScore: 0,
        riskReasons: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      // Locks de estoque em ordem estável de variantId: dois checkouts com
      // os mesmos itens em ordens inversas não deadlockam entre si.
      for (const snap of [...snapshots].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
        await tx.insert(schema.orderItems).values({
          id: crypto.randomUUID(),
          orderId,
          variantId: snap.variantId,
          sku: snap.sku,
          name: snap.name,
          quantity: snap.quantity,
          unitPriceCents: snap.unitPriceCents,
          totalCents: snap.unitPriceCents * snap.quantity,
        });
        await reserveStock(tx as unknown as Db, {
          variantId: snap.variantId,
          quantity: snap.quantity,
          orderId,
          reason: "Checkout iniciado",
        });
      }

      await tx.insert(schema.orderStatusHistory).values({
        id: crypto.randomUUID(),
        orderId,
        fromStatus: null,
        toStatus: "aguardando_pagamento",
        actorType: "system",
        actorSystem: true,
        createdAt: new Date(),
      });

      if (couponId) {
        // Limite conferido de novo DENTRO da transação: a validação do início
        // do checkout é uma leitura; o UPDATE condicional é a garantia.
        const redeemed = await incrementCouponUsage(tx as unknown as Db, couponId);
        if (!redeemed) throw conflict("coupon_exhausted", "Cupom esgotado. Remova o cupom e tente de novo.");
      }
    });
  } catch (e) {
    if (e instanceof CheckoutReplay) {
      // Vencedor já commitou chave (com orderId) + pedido. Mesmo payload →
      // reproduz a resposta dele; payload DIFERENTE na mesma chave → 409
      // (ponto 3: reutilização de chave com payload diverso nunca herda
      // o pedido alheio, nem na corrida).
      const [winner] = await db
        .select()
        .from(schema.idempotencyKeys)
        .where(eq(schema.idempotencyKeys.key, idemKey))
        .limit(1);
      if (winner?.payloadHash && winner.payloadHash !== semanticHash) {
        throw conflict(
          "idempotency_key_reuse",
          "Idempotency-Key já utilizada com outro carrinho/payload.",
        );
      }
      const winnerOrderId = (winner?.result as { orderId?: string } | null)?.orderId;
      if (winnerOrderId) return replayCheckout(db, winnerOrderId, input);
      // Chave existente sem orderId: forma antiga — trata como duplicata.
      throw conflict("checkout_duplicate", "Checkout idêntico já em processamento");
    }
    throw e;
  }

  // RAS-03: "pedido recebido" — só no caminho novo (replays retornaram antes).
  if (context.config) {
    try {
      await notifyCustomerOrderStatus(db, context.config, {
        order: { id: orderId, number: orderNumber, customerId, status: "aguardando_pagamento", totalCents: amountCents },
        toStatus: "aguardando_pagamento",
      });
    } catch (err) {
      console.error("[checkout] alerta de pedido recebido falhou:", err);
    }
  }

  const priorOrdersLast24h = (
    await db
      .select({ n: count() })
      .from(schema.orders)
      .where(
        and(
          eq(schema.orders.customerId, customerId),
          gte(schema.orders.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
        ),
      )
  )[0]?.n ?? 0;

  const failedAttemptsLast24h = (
    await db
      .select({ n: count() })
      .from(schema.payments)
      .innerJoin(schema.orders, eq(schema.payments.orderId, schema.orders.id))
      .where(
        and(
          eq(schema.orders.customerId, customerId),
          eq(schema.payments.status, "recusado"),
          gte(schema.payments.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
        ),
      )
  )[0]?.n ?? 0;

  const customerAddresses = await db.select().from(schema.customerAddresses).where(eq(schema.customerAddresses.customerId, customerId));
  const addressDivergent = customerAddresses.length > 0 && !customerAddresses.some((a) => a.zip === input.address.zip);

  const risk = await assessRisk(db, {
    orderId,
    customerId,
    customerEmail: customer.email,
    customerCpf: customer.cpf,
    totalCents: amountCents,
    ip: context.ip ?? null,
    deviceFingerprint: input.deviceFingerprint ?? null,
    priorOrdersLast24h,
    failedAttemptsLast24h,
    addressDivergent,
  });
  await saveAssessment(db, {
    orderId,
    customerId,
    customerEmail: customer.email,
    customerCpf: customer.cpf,
    totalCents: amountCents,
    ip: context.ip ?? null,
    priorOrdersLast24h,
    failedAttemptsLast24h,
    addressDivergent,
    ...risk,
    deviceFingerprint: input.deviceFingerprint ?? null,
  });

  // Risco reclassifica o pedido (nunca aprova): alto → antifraude;
  // médio/revisão → revisão manual; baixo → permanece aguardando_pagamento.
  let finalStatus: OrderStatus = "aguardando_pagamento";
  if (risk.level === "alto") {
    finalStatus = "em_analise_antifraude";
    await transitionOrder(db, { orderId, to: "em_analise_antifraude", reason: `Score ${risk.score}: ${risk.reasons[0]?.name ?? ""}`, actorLabel: "antifraude" });
  } else if (risk.level === "medio" || requiresReview) {
    finalStatus = "aguardando_revisao_manual";
    await transitionOrder(db, { orderId, to: "aguardando_revisao_manual", reason: `Score ${risk.score}`, actorLabel: "antifraude" });
  }

  const gatewayConfig = await loadGatewayConfig(db, adapter.provider);
  const captureAfterReview = gatewayConfig?.captureAfterReview ?? false;

  let paymentResult: CheckoutResult["payment"];

  if (risk.level === "alto") {
    // Alto risco: NEM COBRANÇA é criada no provedor até revisão humana.
    await db.insert(schema.payments).values({
      id: crypto.randomUUID(),
      orderId,
      provider: adapter.provider,
      method: input.paymentMethod,
      status: "recusado",
      amountCents,
      createdAt: new Date(),
    });
    paymentResult = {
      method: input.paymentMethod,
      provider: adapter.provider,
      status: "recusado",
      providerTransactionId: "",
    };
  } else {
    let created;
    try {
      created = await adapter.createPayment({
        orderId,
        amountCents,
        method: input.paymentMethod,
        customer: { name: customer.name, email: customer.email, cpf: customer.cpf, phone: customer.phone },
        cardToken: input.cardToken,
        installments: input.installments,
      });
    } catch (error) {
      // ---- Timeout/falha ambígua (ponto 5 da revisão): a comunicação
      // falhou, mas a cobrança PODE ter sido criada no provedor. NUNCA
      // cancela sem verificar — cancelar com cobrança viva = pedido morto
      // com dinheiro em trânsito.
      let remote: QueryPaymentResult | null | undefined;
      try {
        remote = adapter.queryPaymentByOrder ? await adapter.queryPaymentByOrder(orderId) : undefined;
      } catch {
        remote = undefined; // consulta também falhou → desconhecido
      }

      if (remote) {
        // A cobrança EXISTE: adota o estado real informado pelo provedor.
        const payId = crypto.randomUUID();
        const remoteStatus = remote.status;
        if (remoteStatus === "aprovado" || remoteStatus === "autorizado") {
          await db.insert(schema.payments).values({
            id: payId,
            orderId,
            provider: adapter.provider,
            method: input.paymentMethod,
            status: remoteStatus,
            amountCents,
            authorizedCents: remoteStatus === "autorizado" ? amountCents : null,
            payload: remote.raw ? JSON.stringify(remote.raw) : null,
            createdAt: new Date(),
          });
          const to = remoteStatus === "aprovado" ? "pagamento_aprovado" : "pagamento_em_processamento";
          await transitionOrder(db, { orderId, to, reason: "Cobrança confirmada por consulta ao gateway após falha de comunicação", actorLabel: "checkout" });
          finalStatus = to;
          paymentResult = {
            method: input.paymentMethod,
            provider: adapter.provider,
            status: remoteStatus,
            providerTransactionId: "",
          };
          throw serviceUnavailable(
            "gateway_timeout_resolved",
            "O gateway registrou a cobrança durante a instabilidade. O pedido segue conforme o estado registrado — aguarde a confirmação ou verifique em seus pedidos.",
          );
        }
        if (remoteStatus === "pendente") {
          // Cobrança criada e aguardando confirmação financeira: NADA é
          // cancelado. Pedido permanece aguardando_pagamento com estoque
          // reservado; o webhook/reconciliação resolve o resultado real.
          await db.insert(schema.payments).values({
            id: payId,
            orderId,
            provider: adapter.provider,
            method: input.paymentMethod,
            status: "pendente",
            amountCents,
            payload: remote.raw ? JSON.stringify(remote.raw) : null,
            createdAt: new Date(),
          });
          await audit(db, {
            action: "checkout.gateway_unknown_result",
            entity: "order",
            entityId: orderId,
            actorLabel: "checkout",
            after: { provider: adapter.provider, remoteStatus, recovered: true },
          });
          throw serviceUnavailable(
            "gateway_unknown_result",
            "A cobrança foi criada no gateway, mas o resultado ainda não foi confirmado. O pedido permanece reservado — aguarde a confirmação financeira.",
          );
        }
        // recusado/expirado/estornado no provedor = falha definitiva.
        await transitionOrder(db, {
          orderId,
          to: "cancelado",
          reason: `Falha do gateway ${adapter.provider} (cobrança recusada/expirada no provedor): ${error instanceof Error ? error.message : String(error)}`.slice(0, 300),
          actorLabel: "checkout",
        });
        finalStatus = "cancelado";
        throw serviceUnavailable(
          "gateway_unavailable",
          "Gateway indisponível no momento — tente novamente em instantes ou escolha outra forma de pagamento.",
        );
      }

      if (remote === null) {
        // Provedor CONFIRMA que não há cobrança: falha definitiva, cancela
        // com segurança (estoque liberado).
        await transitionOrder(db, {
          orderId,
          to: "cancelado",
          reason: `Falha do gateway ${adapter.provider} (sem cobrança no provedor): ${error instanceof Error ? error.message : String(error)}`.slice(0, 300),
          actorLabel: "checkout",
        });
        finalStatus = "cancelado";
        throw serviceUnavailable(
          "gateway_unavailable",
          "Gateway indisponível no momento — tente novamente em instantes ou escolha outra forma de pagamento.",
        );
      }

      // Desconhecido (sem queryPaymentByOrder ou consulta falhou): NÃO
      // cancela, NÃO libera estoque. Pedido permanece aguardando_pagamento
      // com reserva; pagamento fica pendente sem referência; a
      // reconciliação resolve quando o provedor responder.
      await db.insert(schema.payments).values({
        id: crypto.randomUUID(),
        orderId,
        provider: adapter.provider,
        method: input.paymentMethod,
        status: "pendente",
        amountCents,
        createdAt: new Date(),
      });
      await audit(db, {
        action: "checkout.gateway_unknown_result",
        entity: "order",
        entityId: orderId,
        actorLabel: "checkout",
        after: { provider: adapter.provider, error: error instanceof Error ? error.message : String(error) },
      });
      throw serviceUnavailable(
        "gateway_unknown_result",
        "Não foi possível confirmar a cobrança no gateway — o pedido permanece reservado e será conciliado automaticamente. Tente novamente em instantes ou aguarde a confirmação.",
      );
    }

    let finalPaymentStatus: "pendente" | "autorizado" | "aprovado" | "recusado" = created.status;
    if (created.status === "autorizado" && !captureAfterReview && risk.level === "baixo") {
      let captured;
      try {
        captured = await adapter.capture(created.providerTransactionId, amountCents);
      } catch (error) {
        // ---- Captura com timeout: a AUTORIZAÇÃO existe (dinheiro reservado
        // no emissor) — cancelar é proibido. Pagamento fica `autorizado`,
        // pedido vai para pagamento_em_processamento (estado coerente:
        // autorização aguardando captura), 503. Reconciliação/conciliação
        // resolve a captura depois.
        await db.insert(schema.payments).values({
          id: crypto.randomUUID(),
          orderId,
          provider: adapter.provider,
          method: input.paymentMethod,
          status: "autorizado",
          amountCents,
          authorizedCents: amountCents,
          providerTransactionId: created.providerTransactionId,
          payload: created.payload ?? null,
          expiresAt: created.expiresAt ?? null,
          createdAt: new Date(),
        });
        await transitionOrder(db, {
          orderId,
          to: "pagamento_em_processamento",
          reason: `Captura com resultado desconhecido no gateway ${adapter.provider}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200),
          actorLabel: "checkout",
        });
        finalStatus = "pagamento_em_processamento";
        await audit(db, {
          action: "checkout.capture_unknown_result",
          entity: "order",
          entityId: orderId,
          actorLabel: "checkout",
          after: { providerTransactionId: created.providerTransactionId, error: error instanceof Error ? error.message : String(error) },
        });
        paymentResult = {
          method: input.paymentMethod,
          provider: adapter.provider,
          status: "autorizado",
          payload: created.payload,
          expiresAt: created.expiresAt,
          providerTransactionId: created.providerTransactionId,
        };
        throw serviceUnavailable(
          "capture_unknown_result",
          "A cobrança foi autorizada, mas a confirmação da captura está pendente no gateway. O pedido permanece reservado — aguarde a confirmação.",
        );
      }
      // Captura CONFIRMADA pelo provedor: só "aprovado" libera o pedido.
      // "autorizado"/"pendente" = captura não confirmada (dinheiro reservado
      // no emissor, desfecho em curso) → o pedido fica em
      // pagamento_em_processamento e a reconciliação resolve.
      // "recusado" = o provedor NEGOU a captura de forma definitiva.
      finalPaymentStatus =
        captured.status === "aprovado"
          ? "aprovado"
          : captured.status === "recusado"
            ? "recusado"
            : "autorizado";
      if (captured.status !== "aprovado") {
        await audit(db, {
          action: "checkout.capture_not_confirmed",
          entity: "order",
          entityId: orderId,
          actorLabel: "checkout",
          after: {
            provider: adapter.provider,
            captureStatus: captured.status,
            providerTransactionId: created.providerTransactionId,
          },
        });
      }
    }

    await db.insert(schema.payments).values({
      id: crypto.randomUUID(),
      orderId,
      provider: adapter.provider,
      method: input.paymentMethod,
      status: finalPaymentStatus === "aprovado" ? "aprovado" : finalPaymentStatus === "autorizado" ? "autorizado" : finalPaymentStatus === "recusado" ? "recusado" : "pendente",
      amountCents,
      authorizedCents: finalPaymentStatus === "aprovado" || finalPaymentStatus === "autorizado" ? amountCents : null,
      providerTransactionId: created.providerTransactionId,
      payload: created.payload ?? null,
      expiresAt: created.expiresAt ?? null,
      capturedAt: finalPaymentStatus === "aprovado" ? new Date() : null,
      createdAt: new Date(),
    });

    // ---- Estado do pedido derivado EXCLUSIVAMENTE do resultado financeiro:
    //   aprovado (cartão capturado)       → pagamento_aprovado
    //   autorizado (captura após revisão) → pagamento_em_processamento
    //   pendente (PIX/boleto criados)     → permanece aguardando_pagamento
    //   recusado                          → cancelado (libera estoque)
    const payRows = await db.select().from(schema.payments).where(eq(schema.payments.orderId, orderId));
    const paymentRow = payRows[0]!;
    if (finalPaymentStatus === "aprovado") {
      await transitionOrder(db, { orderId, to: "pagamento_aprovado", actorLabel: "checkout" });
      finalStatus = "pagamento_aprovado";
    } else if (finalPaymentStatus === "autorizado") {
      await transitionOrder(db, { orderId, to: "pagamento_em_processamento", actorLabel: "checkout" });
      finalStatus = "pagamento_em_processamento";
    } else if (finalPaymentStatus === "recusado") {
      await transitionOrder(db, { orderId, to: "cancelado", reason: "Pagamento recusado", actorLabel: "checkout" });
      finalStatus = "cancelado";
    }

    paymentResult = {
      method: input.paymentMethod,
      provider: adapter.provider,
      status: finalPaymentStatus,
      payload: created.payload,
      expiresAt: created.expiresAt,
      providerTransactionId: created.providerTransactionId,
    };

    // ---- Corrida checkout×webhook: o webhook pode ter chegado ENTRE o
    // createPayment no provedor e o INSERT do pagamento local. Eventos
    // pendentes gravados sem paymentId são aplicados agora.
    await applyPendingEventsForPayment(db, {
      provider: adapter.provider,
      payment: paymentRow,
      adapterParseWebhook: (raw) => adapter.parseWebhook(raw),
    });
    const [reloaded] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId));
    if (reloaded && reloaded.status !== finalStatus) {
      // O webhook aplicou algo entre a transição e aqui — o resultado do
      // checkout reflete o estado real.
      finalStatus = reloaded.status as OrderStatus;
      const reloadedPay = (await db.select().from(schema.payments).where(eq(schema.payments.id, paymentRow.id)))[0];
      if (reloadedPay) {
        paymentResult.status = (reloadedPay.status === "aprovado"
          ? "aprovado"
          : reloadedPay.status === "recusado"
            ? "recusado"
            : reloadedPay.status === "autorizado"
              ? "autorizado"
              : "pendente") as PaymentStatus;
      }
    }
  }

  checkoutCache.set(fingerprint, { orderId, expiresAt: Date.now() + 5 * 60 * 1000 });
  // Teto do cache em memória: acima do limite, remove as entradas mais
  // antigas (ordem de inserção do Map) até voltar ao teto.
  while (checkoutCache.size > CHECKOUT_CACHE_MAX) {
    const oldest = checkoutCache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    checkoutCache.delete(oldest);
  }

  await audit(db, {
    action: "order.created",
    entity: "order",
    entityId: orderId,
    after: { number: orderNumber, totalCents: amountCents, risk: risk.level, score: risk.score },
    ip: context.ip,
    correlationId: context.correlationId,
  });

  return { orderId, orderNumber, status: finalStatus, payment: paymentResult };
}
