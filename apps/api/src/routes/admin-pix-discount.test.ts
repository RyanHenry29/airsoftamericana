// language: TS, file: apps/api/src/routes/admin-pix-discount.test.ts, target: vitest + PGlite
/**
 * FONTE ÚNICA do desconto PIX.
 *
 * A regra comercial fica em `system_settings.commercial.pix_discount_percent`
 * ("Dados da loja → Desconto PIX"). O campo por provedor em
 * `gateway_configs.pixDiscountPercent` é ESPELHO: as duas telas do painel
 * escrevem na mesma fonte e o checkout cobra exatamente o valor anunciado.
 *
 * Cobre:
 *  (a) PUT /api/admin/gateways/:provider reflete em system_settings;
 *  (b) PUT /api/admin/settings/commercial reflete em gateway_configs;
 *  (c) GET /api/admin/gateways devolve o valor da fonte (nunca um número
 *      divergente guardado por provedor).
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { createServer } from "../../index.js";
import { getDb, schema, type Db } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { hashPassword } from "../lib/crypto.js";
import { csrfTokenFor } from "../lib/csrf.js";
import { createSession, ADMIN_SESSION_COOKIE } from "../services/sessions.js";

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

let db: Db;
let app: Awaited<ReturnType<typeof createServer>>;
let admin: { token: string; csrf: string };

function headers() {
  return {
    cookie: `${ADMIN_SESSION_COOKIE}=${admin.token}`,
    "x-csrf-token": admin.csrf,
    "content-type": "application/json",
  };
}

const COMMERCIAL_BASE = {
  pix_discount_percent: 7,
  installments: 3,
  installment_interest_free: true,
  min_installment_cents: 9000,
  free_shipping_from_cents: 79900,
  shipping_carriers: ["Correios - PAC"],
  whatsapp: "5519984504992",
  email: "contato@t.local",
  address: { street: "Rua da Loja", district: "Centro", city: "Americana", state: "SP", zip: "13466-060" },
  service_hours: "Segunda a sexta",
  social: { instagram: "airsoft_americana", whatsapp: "5519984504992" },
  announcement: "ENTREGA PARA TODO O BRASIL",
};

async function seedCommercial(overrides: Partial<typeof COMMERCIAL_BASE> = {}) {
  await db.insert(schema.systemSettings).values({
    key: "commercial",
    value: { ...COMMERCIAL_BASE, ...overrides } as any,
  });
}

async function readCommercial() {
  const rows = await db.select().from(schema.systemSettings).where(eq(schema.systemSettings.key, "commercial"));
  return (rows[0]?.value ?? {}) as Record<string, any>;
}

async function seedGateway(provider: string, pixDiscountPercent: number) {
  await db.insert(schema.gatewayConfigs).values({
    id: crypto.randomUUID(),
    provider,
    enabled: true,
    isDefault: provider === "mercadopago",
    methods: ["pix", "cartao", "boleto"],
    pixDiscountPercent,
  });
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `pix-admin-${RUN}@t.local`,
      passwordHash: await hashPassword("Senha123!"),
      name: "Operador PIX",
      role: "superadmin",
      active: true,
      mfaEnabled: true,
    })
    .returning();
  const session = await createSession(db, { userId: user!.id, mfaVerified: true });
  admin = { token: session.token, csrf: csrfTokenFor(session.token) };
  app = await createServer();
  await app.ready();
});

beforeEach(async () => {
  await db.execute(`DELETE FROM "system_settings"`);
  await db.execute(`DELETE FROM "gateway_configs"`);
  await seedCommercial();
});

afterAll(async () => {
  await app?.close();
});

describe("desconto PIX — fonte única", () => {
  it("PUT /api/admin/gateways/:provider grava na fonte (Dados da loja)", async () => {
    await seedGateway("mercadopago", 0);

    const res = await app.inject({
      method: "PUT",
      url: "/api/admin/gateways/mercadopago",
      headers: headers(),
      payload: { pixDiscountPercent: 9 },
    });

    expect(res.statusCode).toBe(200);
    const commercial = await readCommercial();
    expect(commercial.pix_discount_percent).toBe(9);
    // As demais condições comerciais continuam intactas.
    expect(commercial.free_shipping_from_cents).toBe(79900);
    expect(commercial.installments).toBe(3);

    const rows = await db.select().from(schema.gatewayConfigs).where(eq(schema.gatewayConfigs.provider, "mercadopago"));
    expect(rows[0]!.pixDiscountPercent).toBe(9);
  });

  it("PUT /api/admin/settings/commercial espelha em todos os provedores", async () => {
    await seedGateway("mercadopago", 0);
    await seedGateway("sandbox", 5);

    const res = await app.inject({
      method: "PUT",
      url: "/api/admin/settings/commercial",
      headers: headers(),
      payload: { value: { ...COMMERCIAL_BASE, pix_discount_percent: 12 } },
    });

    expect(res.statusCode).toBe(200);
    const commercial = await readCommercial();
    expect(commercial.pix_discount_percent).toBe(12);

    const rows = await db.select().from(schema.gatewayConfigs);
    expect(rows.length).toBe(2);
    for (const row of rows) {
      expect(row.pixDiscountPercent).toBe(12);
    }
  });

  it("GET /api/admin/gateways mostra o valor da fonte, não o divergente do provedor", async () => {
    await seedGateway("mercadopago", 0);
    await seedGateway("sandbox", 5);
    await db.update(schema.systemSettings).set({ value: { ...COMMERCIAL_BASE, pix_discount_percent: 7 } as any });

    const res = await app.inject({
      method: "GET",
      url: "/api/admin/gateways",
      headers: headers(),
    });

    expect(res.statusCode).toBe(200);
    const items = res.json().items as Array<{ provider: string; pixDiscountPercent: number }>;
    expect(items.length).toBe(2);
    for (const item of items) {
      expect(item.pixDiscountPercent).toBe(7);
    }
  });

  it("PUT /api/admin/gateways/:provider sem desconto PIX não mexe na fonte", async () => {
    await seedGateway("mercadopago", 0);

    const res = await app.inject({
      method: "PUT",
      url: "/api/admin/gateways/mercadopago",
      headers: headers(),
      payload: { enabled: true },
    });

    expect(res.statusCode).toBe(200);
    const commercial = await readCommercial();
    expect(commercial.pix_discount_percent).toBe(7);
  });
});
