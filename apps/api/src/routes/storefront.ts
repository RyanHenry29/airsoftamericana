import type { FastifyInstance } from "fastify";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";
import { listProducts, getProductBySlug, type SortKey } from "../services/catalog.js";
import { buildHome, getCommercialSettings, searchSuggestions } from "../services/homepage.js";
import { getCompanyData } from "../services/settings.js";
import { registerBlogRoutes } from "./blog.js";
import { decodeHtmlEntities, orderStatusLabel, shipmentEventLabel } from "@airsoft/shared";
import { trackingUrlFor } from "../services/shipping.js";
import { authRateLimit, trackRateLimitRule, searchRateLimitRule, ticketRateLimitRule } from "../middleware/authRateLimit.js";
import {
  childrenOf,
  countProductsByCategory,
  findBySlug,
  loadTaxonomy,
  subtreeOf,
} from "../services/taxonomy.js";

const SORTS: SortKey[] = [
  "featured_first",
  "news",
  "price_asc",
  "price_desc",
  "name_asc",
  "bestsellers",
];

// Cache HTTP das leituras públicas: mesma tolerância de stale que a loja já
// aceita no Data Cache (60 s) — preço/estoque da vitrine refletem em até 1 min,
// e o save no painel purga o cache da loja. Catálogo/detalhe ficam mais
// curtos (preço/estoque voláteis); nada de cache em rotas com sessão/PII.
const PUBLIC_CACHE_60 = "public, max-age=60, s-maxage=60, stale-while-revalidate=300";
const PUBLIC_CACHE_CATALOG = "public, max-age=0, s-maxage=30, stale-while-revalidate=60";

// Limite leve para leituras públicas (anti-scraping/DoS). Não altera contratos.
const publicReadRateLimitRule = {
  scope: "store.publicRead",
  max: 180,
  windowMs: 60_000,
  blockMs: 60_000,
  message: "Muitas requisições em pouco tempo. Aguarde um minuto e tente de novo.",
} as const;

function intParam(value: string | undefined): number | undefined {
  if (value == null || value === "") return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Rotas públicas da loja. Tudo que a vitrine mostra sai daqui — preço,
 * estoque e disponibilidade são sempre recalculados no servidor.
 */
export function registerStorefrontRoutes(app: FastifyInstance, db: Db): void {
  // ---------------------------------------------------------------- Home
  app.get("/api/store/home", { preHandler: authRateLimit(publicReadRateLimitRule) }, async (_request, reply) => {
    reply.header("cache-control", PUBLIC_CACHE_60);
    reply.send(await buildHome(db));
  });

  // ---------------------------------------------------------------- Catálogo
  app.get("/api/store/products", async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const page = Math.max(1, intParam(q.page) ?? 1);
    const limit = Math.min(60, Math.max(1, intParam(q.limit) ?? 24));
    const sort = (SORTS.includes(q.sort as SortKey) ? q.sort : "featured_first") as SortKey;

    const category = (q.categoria ?? q.category ?? "").trim().slice(0, 120) || undefined;
    const brand = (q.brand ?? "").trim().slice(0, 120) || undefined;
    const search = (q.q ?? "").trim().slice(0, 120) || undefined;
    const specKey = (q.specKey ?? "").trim().slice(0, 80) || undefined;
    const specValue = (q.specValue ?? "").trim().slice(0, 120) || undefined;
    const condRaw = (q.condicao ?? q.condition ?? "").trim().slice(0, 20);
    const condicao = condRaw === "novo" || condRaw === "usado" || condRaw === "seminovo" ? condRaw : undefined;
    const result = await listProducts(db, {
      category,
      brand,
      q: search,
      sort,
      page,
      limit,
      minPriceCents: intParam(q.minPrice),
      maxPriceCents: intParam(q.maxPrice),
      onlyAvailable: q.disponivel === "1" || q.disponivel === "true",
      specKey,
      specValue,
      condicao,
    });

    reply.header("cache-control", PUBLIC_CACHE_CATALOG);
    reply.send({
      items: result.products,
      total: result.total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(result.total / limit)),
      facets: result.facets,
    });
  });

  // ---------------------------------------------------------------- Produto
  app.get("/api/store/products/:slug", { preHandler: authRateLimit(publicReadRateLimitRule) }, async (request, reply) => {
    const { slug: rawSlug } = request.params as { slug: string };
    const slug = (rawSlug ?? "").slice(0, 160);
    const found = await getProductBySlug(db, slug);
    if (!found) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Produto não encontrado" } });
      return;
    }

    // Relacionados/compatíveis completos (preço, foto, estoque) para vitrine.
    // Sem relação curada, cai para a mesma categoria (comportamento do
    // WooCommerce do site real): PDP de produto novo não nasce sem relacionados.
    const relatedIds = found.related.map((r) => r.id);
    const compatibleIds = (found.compatibleIds ?? []) as string[];
    const [relatedInit, compatibleFull] = await Promise.all([
      relatedIds.length ? (await listProducts(db, { ids: relatedIds, page: 1, limit: relatedIds.length, skipFacets: true })).products : Promise.resolve([]),
      compatibleIds.length ? (await listProducts(db, { ids: compatibleIds, page: 1, limit: compatibleIds.length, skipFacets: true })).products : Promise.resolve([]),
    ]);
    let relatedFull = relatedInit;
    if (!relatedFull.length && found.product.categorySlug) {
      const fb = await listProducts(db, { category: found.product.categorySlug, sort: "featured_first", page: 1, limit: 5, skipFacets: true });
      relatedFull = fb.products.filter((p) => p.slug !== slug).slice(0, 4);
    }
    const orderR = new Map(relatedIds.map((id, index) => [id, index]));
    relatedFull.sort((a, b) => (orderR.get(a.id) ?? 0) - (orderR.get(b.id) ?? 0));
    const orderC = new Map(compatibleIds.map((id, index) => [id, index]));
    compatibleFull.sort((a, b) => (orderC.get(a.id) ?? 0) - (orderC.get(b.id) ?? 0));

    reply.header("cache-control", PUBLIC_CACHE_CATALOG);
    reply.send({ ...found.product, related: relatedFull, compatible: compatibleFull });
  });

  // ---------------------------------------------------------------- Taxonomia
  app.get("/api/store/categories", { preHandler: authRateLimit(publicReadRateLimitRule) }, async (_request, reply) => {
    const rows = await db
      .select()
      .from(schema.categories)
      .where(eq(schema.categories.active, true))
      .orderBy(asc(schema.categories.position), asc(schema.categories.name));

    const tree = rows
      .filter((c) => !c.parentId)
      .map((root) => ({
        ...root,
        name: decodeHtmlEntities(root.name),
        description: root.description ? decodeHtmlEntities(root.description) : root.description,
        children: rows
          .filter((c) => c.parentId === root.id)
          .map((child) => ({
            ...child,
            name: decodeHtmlEntities(child.name),
            description: child.description ? decodeHtmlEntities(child.description) : child.description,
            children: rows
              .filter((g) => g.parentId === child.id)
              .map((g) => ({
                id: g.id,
                name: decodeHtmlEntities(g.name),
                slug: g.slug,
                ageRestricted: g.ageRestricted,
                parentId: g.parentId,
                active: g.active,
                position: g.position,
              })),
          })),
      }));

    reply.header("cache-control", PUBLIC_CACHE_60);
    reply.send(tree);
  });

  app.get("/api/store/brands", { preHandler: authRateLimit(publicReadRateLimitRule) }, async (_request, reply) => {
    const rows = await db
      .select()
      .from(schema.brands)
      .where(eq(schema.brands.active, true))
      .orderBy(asc(schema.brands.position), asc(schema.brands.name));

    // Contagem em lote (evita N+1 por marca).
    const counts = rows.length
      ? await db
          .select({ brandId: schema.products.brandId, count: sql`count(*)::int` })
          .from(schema.products)
          .where(and(eq(schema.products.published, true), sql`${schema.products.brandId} is not null`))
          .groupBy(schema.products.brandId)
      : [];
    const countByBrand = new Map(counts.map((c) => [c.brandId, Number(c.count)]));

    const items = rows.map((brand) => ({
      id: brand.id,
      name: decodeHtmlEntities(brand.name),
      slug: brand.slug,
      logoUrl: brand.logoUrl,
      description: brand.description ? decodeHtmlEntities(brand.description) : brand.description,
      productCount: countByBrand.get(brand.id) ?? 0,
    }));
    reply.header("cache-control", PUBLIC_CACHE_60);
    reply.send(items);
  });

  // ---------------------------------------------------------------- Departamento
  //
  // O menu navega por departamento, categoria E subcategoria (o slug é
  // hierárquico). A rota resolve qualquer nível e devolve a subárvore
  // inteira — resolver só a raiz dava 404 em todo link de subcategoria.
  app.get("/api/store/departments/:slug", { preHandler: authRateLimit(publicReadRateLimitRule) }, async (request, reply) => {
    const { slug: rawSlug } = request.params as { slug: string };
    const slug = (rawSlug ?? "").slice(0, 160);
    const nodes = await loadTaxonomy(db);
    const node = findBySlug(nodes, slug);
    if (!node) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Departamento não encontrado" } });
      return;
    }

    const parent = node.parentId ? nodes.find((n) => n.id === node.parentId) : undefined;
    const subtree = subtreeOf(nodes, node);
    const products = await listProducts(db, {
      category: node.slug,
      page: 1,
      limit: 12,
      sort: "featured_first",
      skipFacets: true,
    });

    const counts = await countProductsByCategory(db, subtree.map((n) => n.id));
    const children = childrenOf(nodes, node.id).map((child) => {
      const childSubtree = subtreeOf(nodes, child);
      const productCount = childSubtree.reduce(
        (sum, descendant) => sum + (counts.get(descendant.id) ?? 0),
        0,
      );
      return {
        id: child.id,
        name: decodeHtmlEntities(child.name),
        slug: child.slug,
        imageUrl: child.imageUrl,
        ageRestricted: child.ageRestricted,
        productCount,
      };
    });

    reply.header("cache-control", PUBLIC_CACHE_60);
    reply.send({
      id: node.id,
      name: decodeHtmlEntities(node.name),
      slug: node.slug,
      description: node.description ? decodeHtmlEntities(node.description) : node.description,
      // Sem foto própria, a subcategoria herda a do departamento — página sem
      // imagem parece página quebrada.
      imageUrl: node.imageUrl ?? parent?.imageUrl ?? null,
      ageRestricted: node.ageRestricted,
      parent: parent
        ? { id: parent.id, name: decodeHtmlEntities(parent.name), slug: parent.slug, imageUrl: parent.imageUrl }
        : null,
      children,
      products: products.products,
      total: products.total,
    });
  });

  // ---------------------------------------------------------------- Condições comerciais
  app.get("/api/store/settings", { preHandler: authRateLimit(publicReadRateLimitRule) }, async (_request, reply) => {
    reply.header("cache-control", PUBLIC_CACHE_60);
    reply.send(await getCommercialSettings(db));
  });

  // ---------------------------------------------------------------- Dados da empresa (CNPJ do rodapé)
  app.get("/api/store/company", { preHandler: authRateLimit(publicReadRateLimitRule) }, async (_request, reply) => {
    reply.header("cache-control", PUBLIC_CACHE_60);
    reply.send({ company: await getCompanyData(db) });
  });

  // ---------------------------------------------------------- Perfil público do cliente
  // Foto + avaliações/perguntas públicas de quem avaliou/perguntou. NUNCA:
  // e-mail, CPF, telefone, endereço ou lista de compras — compras são privadas
  // da conta; o perfil mostra só estatísticas (totais aprovados) e o conteúdo
  // que já é público nas PDPs (avaliação/pergunta com status "aprovado",
  // nunca pendente).
  app.get("/api/store/customers/:id/profile", { preHandler: authRateLimit(publicReadRateLimitRule) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [customer] = await db
      .select({ id: schema.customers.id, name: schema.customers.name, createdAt: schema.customers.createdAt })
      .from(schema.customers)
      .where(eq(schema.customers.id, id))
      .limit(1);
    if (!customer) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Cliente não encontrado" } });
      return;
    }
    const reviewRows = await db
      .select({
        id: schema.productReviews.id,
        rating: schema.productReviews.rating,
        title: schema.productReviews.title,
        body: schema.productReviews.body,
        createdAt: schema.productReviews.createdAt,
        productName: schema.products.name,
        productSlug: schema.products.slug,
      })
      .from(schema.productReviews)
      .innerJoin(schema.products, eq(schema.products.id, schema.productReviews.productId))
      .where(and(eq(schema.productReviews.customerId, id), eq(schema.productReviews.status, "aprovado")))
      .orderBy(sql`${schema.productReviews.createdAt} DESC`)
      .limit(20);
    const [countRow] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.productReviews)
      .where(and(eq(schema.productReviews.customerId, id), eq(schema.productReviews.status, "aprovado")));
    const questionRows = await db
      .select({
        id: schema.productQuestions.id,
        question: schema.productQuestions.question,
        answer: schema.productQuestions.answer,
        createdAt: schema.productQuestions.createdAt,
        productName: schema.products.name,
        productSlug: schema.products.slug,
      })
      .from(schema.productQuestions)
      .innerJoin(schema.products, eq(schema.products.id, schema.productQuestions.productId))
      .where(and(eq(schema.productQuestions.customerId, id), eq(schema.productQuestions.status, "aprovado")))
      .orderBy(sql`${schema.productQuestions.createdAt} DESC`)
      .limit(20);
    const [questionCountRow] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.productQuestions)
      .where(and(eq(schema.productQuestions.customerId, id), eq(schema.productQuestions.status, "aprovado")));
    reply.send({
      id: customer.id,
      firstName: decodeHtmlEntities(customer.name).trim().split(/\s+/)[0] ?? "Cliente",
      memberSince: customer.createdAt,
      reviewCount: Number(countRow?.n ?? 0),
      questionCount: Number(questionCountRow?.n ?? 0),
      reviews: reviewRows.map((r) => ({
        id: r.id,
        rating: r.rating,
        title: r.title ? decodeHtmlEntities(r.title) : null,
        body: decodeHtmlEntities(r.body),
        createdAt: r.createdAt,
        productName: r.productName,
        productSlug: r.productSlug,
      })),
      questions: questionRows.map((q) => ({
        id: q.id,
        question: decodeHtmlEntities(q.question),
        answer: q.answer ? decodeHtmlEntities(q.answer) : null,
        createdAt: q.createdAt,
        productName: q.productName,
        productSlug: q.productSlug,
      })),
    });
  });

  // Foto pública do perfil (a mesma bytes da conta): sem foto = 404 e a UI
  // cai para as iniciais. Cache público curto — trocar a foto muda a URL via
  // parâmetro ?v= na UI da vitrine.
  app.get("/api/store/customers/:id/avatar", { preHandler: authRateLimit(publicReadRateLimitRule) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [row] = await db
      .select({ mime: schema.customerAvatars.mime, bytes: schema.customerAvatars.bytes })
      .from(schema.customerAvatars)
      .where(eq(schema.customerAvatars.customerId, id))
      .limit(1);
    if (!row) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Sem foto de perfil" } });
      return;
    }
    reply.header("cache-control", "public, max-age=3600");
    reply.type(row.mime);
    reply.send(row.bytes);
  });

  // ---------------------------------------------------------------- Rastreamento de pedido
  // Exige número do pedido + e-mail cadastrado: devolve só o que é do cliente.
  app.get("/api/store/orders/track", { preHandler: authRateLimit(trackRateLimitRule) }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const number = (q.number ?? "").trim().toUpperCase();
    const email = (q.email ?? "").trim().toLowerCase();
    if (!number || !email) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Informe o número do pedido e o e-mail" } });
      return;
    }

    const rows = await db
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.number, number))
      .limit(1);
    const order = rows[0];
    if (!order) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Pedido não encontrado" } });
      return;
    }

    const customer = (
      await db.select().from(schema.customers).where(eq(schema.customers.id, order.customerId)).limit(1)
    )[0];
    if (!customer || customer.email.toLowerCase() !== email) {
      reply.status(404);
      reply.send({ error: { code: "not_found", message: "Pedido não encontrado" } });
      return;
    }

    const items = await db
      .select({
        name: schema.orderItems.name,
        quantity: schema.orderItems.quantity,
        unitPriceCents: schema.orderItems.unitPriceCents,
        totalCents: schema.orderItems.totalCents,
      })
      .from(schema.orderItems)
      .where(eq(schema.orderItems.orderId, order.id));

    const shipments = await db
      .select()
      .from(schema.shipments)
      .where(eq(schema.shipments.orderId, order.id))
      .orderBy(asc(schema.shipments.createdAt));

    const events = shipments.length
      ? await db
          .select()
          .from(schema.shippingEvents)
          .where(eq(schema.shippingEvents.shipmentId, shipments[0]!.id))
          .orderBy(asc(schema.shippingEvents.createdAt))
      : [];

    const history = await db
      .select({
        toStatus: schema.orderStatusHistory.toStatus,
        reason: schema.orderStatusHistory.reason,
        createdAt: schema.orderStatusHistory.createdAt,
      })
      .from(schema.orderStatusHistory)
      .where(eq(schema.orderStatusHistory.orderId, order.id))
      .orderBy(asc(schema.orderStatusHistory.createdAt));

    // Linha do tempo unificada (auditoria Fase 5): eventos de pedido +
    // eventos de expedição no mesmo eixo cronológico, com rótulo comercial
    // vindo da fonte única (@airsoft/shared) e nunca texto de status cru.
    const timeline = [...history.map((h) => ({
      status: h.toStatus,
      label: orderStatusLabel(h.toStatus),
      at: h.createdAt instanceof Date ? h.createdAt.toISOString() : h.createdAt,
      kind: "order" as const,
      description: h.reason,
    })), ...events.map((e) => ({
      status: e.status,
      label: shipmentEventLabel(e.status),
      at: e.createdAt instanceof Date ? e.createdAt.toISOString() : e.createdAt,
      kind: "shipment" as const,
      description: e.description,
    }))].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

    const shipmentRow = shipments[0];
    const shipment = shipmentRow
      ? {
          carrier: shipmentRow.carrier,
          trackingCode: shipmentRow.trackingCode,
          trackingUrl: trackingUrlFor(shipmentRow.carrier, shipmentRow.trackingCode),
          estimatedDays: shipmentRow.estimatedDays,
          shippedAt: shipmentRow.shippedAt instanceof Date ? shipmentRow.shippedAt.toISOString() : shipmentRow.shippedAt,
          deliveredAt: shipmentRow.deliveredAt instanceof Date ? shipmentRow.deliveredAt.toISOString() : shipmentRow.deliveredAt,
          estimatedDelivery: shipmentRow.deliveredAt
            ? shipmentRow.deliveredAt instanceof Date
              ? shipmentRow.deliveredAt.toISOString()
              : shipmentRow.deliveredAt
            : shipmentRow.shippedAt && shipmentRow.estimatedDays != null
              ? new Date((shipmentRow.shippedAt instanceof Date ? shipmentRow.shippedAt : new Date(shipmentRow.shippedAt)).getTime() + shipmentRow.estimatedDays * 24 * 60 * 60 * 1000).toISOString()
              : null,
        }
      : null;

    reply.send({
      order: {
        number: order.number,
        status: order.status,
        statusLabel: orderStatusLabel(order.status),
        subtotalCents: order.subtotalCents,
        discountCents: order.discountCents,
        shippingCents: order.shippingCents,
        totalCents: order.totalCents,
        paymentMethod: order.paymentMethod,
        createdAt: order.createdAt instanceof Date ? order.createdAt.toISOString() : order.createdAt,
        updatedAt: order.updatedAt instanceof Date ? order.updatedAt.toISOString() : order.updatedAt,
      },
      items,
      shipment,
      events,
      history,
      timeline,
    });
  });

  // ---------------------------------------------------------------- Chamado de atendimento
  app.post("/api/store/tickets", { preHandler: authRateLimit(ticketRateLimitRule) }, async (request, reply) => {
    const body = request.body as {
      name?: string;
      email?: string;
      subject?: string;
      message?: string;
    };
    const name = (body?.name ?? "").trim();
    const email = (body?.email ?? "").trim().toLowerCase();
    const subject = (body?.subject ?? "").trim();
    const message = (body?.message ?? "").trim();

    if (!name || !email || !subject || !message) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "Preencha todos os campos" } });
      return;
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) {
      reply.status(400);
      reply.send({ error: { code: "invalid_input", message: "E-mail inválido" } });
      return;
    }

    const [ticket] = await db
      .insert(schema.supportTickets)
      .values({ name: name.slice(0, 120), email: email.slice(0, 254), subject: subject.slice(0, 160), message: message.slice(0, 4000) })
      .returning();
    await db.insert(schema.notifications).values({
      kind: "support_ticket",
      title: "Chamado aberto: " + subject.slice(0, 120),
      body: "Novo chamado de " + name,
      severity: "info",
    });
    reply.status(201);
    reply.send({ ticket: ticket ? { id: ticket.id, status: ticket.status } : null });
  });

  // ---------------------------------------------------------------- Sugestões de busca
  app.get("/api/store/search/suggestions", { preHandler: authRateLimit(searchRateLimitRule) }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const term = (q.q ?? "").trim().slice(0, 80);
    reply.header("cache-control", PUBLIC_CACHE_60);
    reply.send(await searchSuggestions(db, term));
  });

  // ---------------------------------------------------------------- Blog editorial
  // Leitura pública (loja) + gestão (painel) — mesma implementação, um registro.
  registerBlogRoutes(app, db);
}
