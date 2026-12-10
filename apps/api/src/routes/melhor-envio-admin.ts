// language: TS, file: apps/api/src/routes/melhor-envio-admin.ts, target: Fastify 5
/**
 * Rotas admin do Melhor Envio (setor LogÃ­stica).
 *
 *   POST /api/admin/orders/:id/melhor-envio/quote  â€” cotaÃ§Ã£o (nÃ£o muta nada)
 *   POST /api/admin/orders/:id/melhor-envio/buy    â€” compra a etiqueta (carrinho â†’ checkout â†’ generate)
 *   POST /api/admin/orders/:id/melhor-envio/sync   â€” sincroniza status via /shipment/tracking
 *
 * Sem token configurado, tudo responde 503 rotulado â€” nunca simula sucesso.
 * A compra move dinheiro real (saldo da carteira Melhor Envio): por isso
 * revalida a cotaÃ§Ã£o no momento da compra e recusa se o serviÃ§o sumiu.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, eq, desc } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";
import { authMiddleware } from "../middleware/auth.js";
import { adminGuard } from "../lib/rbac.js";
import { audit } from "../lib/audit.js";
import { getCommercialSettings, getCompanyData } from "../services/settings.js";
import {
  MELHOR_ENVIO_PROVIDER,
  MelhorEnvioApiError,
  addShipmentToCart,
  checkoutCart,
  generateLabels,
  melhorEnvioFromProcessEnv,
  parseTrackingResponse,
  quoteShipment,
  trackShipments,
  type MelhorEnvioQuoteVolume,
} from "../services/shipping/melhor-envio.js";
import { applyTrackingUpdate } from "../services/shipping/melhor-envio-webhook.js";

const A = authMiddleware;

interface OrderForLabel {
  id: string;
  status: string;
  totalCents: number;
  addressJson: unknown;
}

type AddressJson = {
  recipient?: string;
  street?: string;
  number?: string;
  complement?: string;
  district?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  zip?: string;
};

async function loadOrder(db: Db, id: string): Promise<OrderForLabel | null> {
  const rows = await db.select({
    id: schema.orders.id,
    status: schema.orders.status,
    totalCents: schema.orders.totalCents,
    addressJson: schema.orders.addressJson,
  }).from(schema.orders).where(eq(schema.orders.id, id)).limit(1);
  return rows[0] ?? null;
}

async function loadOrderWeightAndInsurance(db: Db, orderId: string): Promise<{ weightKg: number; insuranceCents: number }> {
  const items = await db
    .select({ quantity: schema.orderItems.quantity, weightGrams: schema.productVariants.weightGrams })
    .from(schema.orderItems)
    .leftJoin(schema.productVariants, eq(schema.productVariants.id, schema.orderItems.variantId))
    .where(eq(schema.orderItems.orderId, orderId));
  const grams = items.reduce((sum, i) => sum + Number(i.weightGrams ?? 0) * Number(i.quantity ?? 0), 0);
  return { weightKg: Math.max(0.05, grams / 1000), insuranceCents: 0 };
}

function parseBodyVolumes(body: unknown): MelhorEnvioQuoteVolume[] | null {
  if (!body || typeof body !== "object") return null;
  const volumes = (body as Record<string, unknown>).volumes;
  if (!Array.isArray(volumes) || volumes.length === 0) return null;
  const out: MelhorEnvioQuoteVolume[] = [];
  for (const v of volumes) {
    const rec = v as Record<string, unknown>;
    const num = (k: string) => Number(rec[k]);
    const volume = { width: num("width"), height: num("height"), length: num("length"), weight: num("weight"), insurance: num("insurance") || 0 };
    if (![volume.width, volume.height, volume.length, volume.weight].every((n) => Number.isFinite(n) && n > 0)) {
      return null;
    }
    out.push(volume);
  }
  if (out.length > 20) return null;
  return out;
}

function resolveFromAddress(settings: Awaited<ReturnType<typeof getCommercialSettings>>, company: Awaited<ReturnType<typeof getCompanyData>>) {
  const a = settings.address;
  const zip = (a?.zip ?? "").replace(/\D/g, "");
  const missing: string[] = [];
  if (!zip || zip.length !== 8) missing.push("endereÃ§o da loja (CEP)");
  if (!a?.street) missing.push("endereÃ§o da loja (rua)");
  if (!a?.city) missing.push("endereÃ§o da loja (cidade)");
  if (!a?.state) missing.push("endereÃ§o da loja (UF)");
  if (!company?.cnpj) missing.push("CNPJ nos dados da empresa (painel â†’ Dados da loja)");
  return { ok: missing.length === 0, missing, zip, a, company };
}

export function registerMelhorEnvioAdminRoutes(app: FastifyInstance, db: Db): void {
  const configuredOr503 = (reply: any): boolean => {
    const runtime = melhorEnvioFromProcessEnv();
    if (!runtime) {
      reply.status(503).send({
        error: {
          code: "melhor_envio_not_configured",
          message: "Melhor Envio nÃ£o configurado: defina MELHOR_ENVIO_ENV e MELHOR_ENVIO_TOKEN no ambiente da API.",
        },
      });
      return false;
    }
    return true;
  };

  // â”€â”€ CotaÃ§Ã£o â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  app.post("/api/admin/orders/:id/melhor-envio/quote", { preHandler: [A, adminGuard("orders", "read")] }, async (request, reply) => {
    if (!configuredOr503(reply)) return;
    const runtime = melhorEnvioFromProcessEnv()!;
    const { id } = request.params as { id: string };
    const order = await loadOrder(db, id);
    if (!order) return reply.status(404).send({ error: { code: "order_not_found", message: "Pedido nÃ£o encontrado" } });

    const settings = await getCommercialSettings(db);
    const company = await getCompanyData(db);
    const from = resolveFromAddress(settings, company);
    if (!from.ok || !from.a) {
      return reply.status(422).send({ error: { code: "sender_incomplete", message: `Remetente incompleto: ${from.missing.join(", ")}.` } });
    }
    const dest = (order.addressJson ?? {}) as AddressJson;
    const destZip = (dest.zip ?? "").replace(/\D/g, "");
    if (destZip.length !== 8) {
      return reply.status(422).send({ error: { code: "recipient_incomplete", message: "EndereÃ§o de entrega do pedido sem CEP vÃ¡lido." } });
    }

    const { weightKg } = await loadOrderWeightAndInsurance(db, id);
    const bodyVolumes = parseBodyVolumes(request.body);
    const volumes = bodyVolumes ?? [
      { width: 30, height: 20, length: 40, weight: weightKg, insurance: order.totalCents / 100 },
    ];

    try {
      const options = await quoteShipment(runtime, {
        fromPostalCode: from.zip,
        toPostalCode: destZip,
        volumes,
      });
      return reply.send({
        orderId: id,
        volumes,
        volumesAreDefault: !bodyVolumes,
        options: options
          .filter((o) => !o.error && o.priceCents > 0)
          .sort((a, b) => a.priceCents - b.priceCents),
        rejected: options.filter((o) => o.error).map((o) => ({ id: o.id, name: o.name, error: o.error })),
      });
    } catch (e) {
      if (e instanceof MelhorEnvioApiError) {
        return reply.status(502).send({ error: { code: "melhor_envio_error", message: e.message, status: e.status } });
      }
      throw e;
    }
  });

  // â”€â”€ Compra da etiqueta â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  app.post("/api/admin/orders/:id/melhor-envio/buy", { preHandler: [A, adminGuard("orders", "update")] }, async (request, reply) => {
    if (!configuredOr503(reply)) return;
    const runtime = melhorEnvioFromProcessEnv()!;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { serviceId?: unknown; volumes?: unknown; invoiceKey?: unknown };
    const serviceId = Number(body.serviceId);
    if (!Number.isInteger(serviceId) || serviceId <= 0) {
      return reply.status(400).send({ error: { code: "invalid_input", message: "serviceId (id do serviÃ§o cotado) Ã© obrigatÃ³rio." } });
    }
    const invoiceKey = typeof body.invoiceKey === "string" && body.invoiceKey.trim() ? body.invoiceKey.trim() : undefined;

    const order = await loadOrder(db, id);
    if (!order) return reply.status(404).send({ error: { code: "order_not_found", message: "Pedido nÃ£o encontrado" } });
    if (!["pagamento_aprovado", "separacao", "preparando_envio"].includes(order.status)) {
      return reply.status(409).send({
        error: { code: "invalid_state", message: `Etiqueta sÃ³ pode ser comprada com pedido pago (atual: ${order.status}).` },
      });
    }
    const existing = await db.select().from(schema.shipments).where(eq(schema.shipments.orderId, id)).limit(1);
    if (existing.length > 0) {
      return reply.status(409).send({ error: { code: "shipment_exists", message: "Pedido jÃ¡ possui expediÃ§Ã£o registrada. Use a sincronizaÃ§Ã£o ou o fluxo manual." } });
    }

    const settings = await getCommercialSettings(db);
    const company = await getCompanyData(db);
    const from = resolveFromAddress(settings, company);
    if (!from.ok || !from.a) {
      return reply.status(422).send({ error: { code: "sender_incomplete", message: `Remetente incompleto: ${from.missing.join(", ")}.` } });
    }
    const dest = (order.addressJson ?? {}) as AddressJson;
    const destZip = (dest.zip ?? "").replace(/\D/g, "");
    if (destZip.length !== 8) {
      return reply.status(422).send({ error: { code: "recipient_incomplete", message: "EndereÃ§o de entrega do pedido sem CEP vÃ¡lido." } });
    }

    const { weightKg } = await loadOrderWeightAndInsurance(db, id);
    const bodyVolumes = parseBodyVolumes(body);
    const volumes = bodyVolumes ?? [
      { width: 30, height: 20, length: 40, weight: weightKg, insurance: order.totalCents / 100 },
    ];
    const items = await db
      .select({ name: schema.orderItems.name, quantity: schema.orderItems.quantity, unitPriceCents: schema.orderItems.unitPriceCents })
      .from(schema.orderItems)
      .where(eq(schema.orderItems.orderId, id));

    try {
      // 1) Recota para validar o serviÃ§o e obter o preÃ§o real (nunca cobrar/gravar preÃ§o do cliente).
      const options = await quoteShipment(runtime, { fromPostalCode: from.zip, toPostalCode: destZip, volumes });
      const chosen = options.find((o) => o.id === serviceId && !o.error);
      if (!chosen) {
        return reply.status(409).send({ error: { code: "service_unavailable", message: "ServiÃ§o nÃ£o disponÃ­vel na cotaÃ§Ã£o atual. RefaÃ§a a cotaÃ§Ã£o." } });
      }

      // 2) Carrinho â†’ checkout (saldo da carteira) â†’ geraÃ§Ã£o da etiqueta.
      const cart = await addShipmentToCart(runtime, {
        service: serviceId,
        from: {
          name: company?.razao_social || company?.nome_fantasia || "Airsoft Americana",
          phone: company?.telefone ?? undefined,
          companyDocument: company?.cnpj,
          address: from.a.street,
          number: "s/n",
          district: from.a.district,
          city: from.a.city,
          stateAbbr: from.a.state,
          postalCode: from.zip,
          email: settings.email || undefined,
        },
        to: {
          name: dest.recipient ?? "Cliente",
          address: dest.street ?? "",
          number: dest.number ?? "s/n",
          complement: dest.complement,
          district: dest.district ?? dest.neighborhood ?? "",
          city: dest.city ?? "",
          stateAbbr: dest.state ?? "",
          postalCode: destZip,
        },
        products: items.map((i) => ({ name: i.name.slice(0, 120), quantity: i.quantity, unitary_value: Number((i.unitPriceCents / 100).toFixed(2)) })),
        volumes,
        insuranceValueCents: order.totalCents,
        invoiceKey,
        tag: id,
        platform: "Airsoft Americana",
      });

      try {
        await checkoutCart(runtime, [cart.id]);
      } catch (e) {
        if (e instanceof MelhorEnvioApiError) {
          return reply.status(502).send({
            error: {
              code: "melhor_envio_checkout",
              message: `Falha ao pagar a etiqueta no Melhor Envio: ${e.message}. A etiqueta ficou no carrinho do Melhor Envio (id ${cart.id}); regularize o saldo e gere a partir dele, ou remova-a lÃ¡.`,
            },
          });
        }
        throw e;
      }
      await generateLabels(runtime, [cart.id]);

      // 3) Persiste a expediÃ§Ã£o.
      const carrier = `${chosen.company ?? "Melhor Envio"} ${chosen.name}`.trim().slice(0, 40);
      const inserted = await db.transaction(async (tx) => {
        const [shipment] = await tx.insert(schema.shipments).values({
          orderId: id,
          carrier,
          shippingCents: chosen.priceCents,
          estimatedDays: chosen.deliveryDays || null,
          provider: MELHOR_ENVIO_PROVIDER,
          providerOrderId: cart.id,
          labelId: cart.id,
          externalStatus: "gerada",
          lastSyncedAt: new Date(),
        }).returning();
        await tx.insert(schema.shippingEvents).values({
          shipmentId: shipment!.id,
          status: "gerada",
          description: `Etiqueta Melhor Envio gerada (${carrier})`,
        });
        return shipment!;
      });

      const actor = (request as FastifyRequest & { user?: { sub?: string } }).user;
      await audit(db, {
        actorUserId: actor?.sub ?? null,
        action: "shipment.label_purchased",
        entity: "shipments",
        entityId: inserted.id,
        after: { provider: MELHOR_ENVIO_PROVIDER, providerOrderId: cart.id, serviceId, priceCents: chosen.priceCents },
      });

      return reply.status(201).send({ shipment: inserted });
    } catch (e) {
      if (e instanceof MelhorEnvioApiError) {
        return reply.status(502).send({ error: { code: "melhor_envio_error", message: e.message, status: e.status } });
      }
      throw e;
    }
  });

  // â”€â”€ SincronizaÃ§Ã£o de status â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  app.post("/api/admin/orders/:id/melhor-envio/sync", { preHandler: [A, adminGuard("orders", "update")] }, async (request, reply) => {
    if (!configuredOr503(reply)) return;
    const runtime = melhorEnvioFromProcessEnv()!;
    const { id } = request.params as { id: string };

    const [shipment] = await db
      .select()
      .from(schema.shipments)
      .where(and(eq(schema.shipments.orderId, id), eq(schema.shipments.provider, MELHOR_ENVIO_PROVIDER)))
      .orderBy(desc(schema.shipments.createdAt))
      .limit(1);
    if (!shipment || !shipment.providerOrderId) {
      return reply.status(404).send({ error: { code: "shipment_not_found", message: "Nenhuma etiqueta Melhor Envio para este pedido." } });
    }

    try {
      const raw = await trackShipments(runtime, [shipment.providerOrderId]);
      const entries = parseTrackingResponse(raw);
      const entry = entries.find((e) => e.id === shipment.providerOrderId) ?? entries[0] ?? null;
      if (!entry) {
        return reply.send({ shipment, synced: false, reason: "empty_tracking_response" });
      }
      const { changed } = await db.transaction((tx) =>
        applyTrackingUpdate(tx as unknown as Db, shipment, {
          rawStatus: entry.status,
          trackingCode: entry.tracking,
          trackingUrl: entry.trackingUrl,
          source: "sync",
        }),
      );


      const [updated] = await db.select().from(schema.shipments).where(eq(schema.shipments.id, shipment.id));
      return reply.send({ shipment: updated, synced: true, changed });
    } catch (e) {
      if (e instanceof MelhorEnvioApiError) {
        return reply.status(502).send({ error: { code: "melhor_envio_error", message: e.message, status: e.status } });
      }
      throw e;
    }
  });
}
