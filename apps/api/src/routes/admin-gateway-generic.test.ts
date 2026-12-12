// language: TS, file: apps/api/src/routes/admin-gateway-generic.test.ts, target: vitest + PGlite
// PAG-01: gateway genérico cadastrável pelo admin — PUT aceita provedor
// customizado com baseUrl/apiKey/métodos válidos (schema), recusa sandbox e
// configuração incompleta ao habilitar; mapeamentos estruturados são
// serializados para o loader conseguir lê-los das credenciais cifradas.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { createServer } from "../../index.js";
import { getDb, schema, type Db } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { hashPassword } from "../lib/crypto.js";
import { csrfTokenFor } from "../lib/csrf.js";
import { createSession, ADMIN_SESSION_COOKIE } from "../services/sessions.js";
import { decryptCredentials } from "../services/payments/types.js";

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

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `gw-admin-${RUN}@t.local`,
      passwordHash: await hashPassword("Senha123!"),
      name: "Operador Gateways",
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
  await db.execute(`DELETE FROM "gateway_configs"`);
});

afterAll(async () => {
  await app?.close();
});

describe("PUT /api/admin/gateways/:provider — provedor genérico", () => {
  it("cadastra e habilita gateway customizado com credenciais cifradas", async () => {
    const res = await app.inject({
      method: "PUT",
      url: "/api/admin/gateways/customgw",
      headers: headers(),
      payload: {
        enabled: true,
        methods: ["pix"],
        credentials: {
          baseUrl: "https://gw.example.test",
          apiKey: "chave-de-teste",
          responseMapping: { id: "data.id", status: "data.status" },
        },
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { gateway: { provider: string; enabled: boolean; hasCredentials: boolean } };
    expect(body.gateway.provider).toBe("customgw");
    expect(body.gateway.enabled).toBe(true);
    expect(body.gateway.hasCredentials).toBe(true);

    const [row] = await db
      .select()
      .from(schema.gatewayConfigs)
      .where(eq(schema.gatewayConfigs.provider, "customgw"));
    expect(String(row?.credentialsEncrypted)).not.toContain("chave-de-teste");
    const creds = decryptCredentials(row as never);
    expect(creds.baseUrl).toBe("https://gw.example.test");
    expect(JSON.parse(creds.responseMapping ?? "{}")).toEqual({ id: "data.id", status: "data.status" });
  });

  it("recusa habilitar com baseUrl inválida ou sem apiKey", async () => {
    const badUrl = await app.inject({
      method: "PUT",
      url: "/api/admin/gateways/customgw",
      headers: headers(),
      payload: { enabled: true, methods: ["pix"], credentials: { baseUrl: "nao-e-url", apiKey: "k" } },
    });
    expect(badUrl.statusCode).toBe(400);
    expect((badUrl.json() as { error: { code: string } }).error.code).toBe("invalid_gateway_config");

    const noKey = await app.inject({
      method: "PUT",
      url: "/api/admin/gateways/customgw",
      headers: headers(),
      payload: { enabled: true, methods: ["pix"], credentials: { baseUrl: "https://gw.example.test" } },
    });
    expect(noKey.statusCode).toBe(400);
    expect((noKey.json() as { error: { code: string } }).error.code).toBe("invalid_gateway_config");
  });

  it("rascunho desabilitado sem credenciais é aceito; sandbox é recusado", async () => {
    const draft = await app.inject({
      method: "PUT",
      url: "/api/admin/gateways/customgw",
      headers: headers(),
      payload: { enabled: false, methods: ["pix"] },
    });
    expect(draft.statusCode).toBe(200);
    expect((draft.json() as { gateway: { hasCredentials: boolean } }).gateway.hasCredentials).toBe(false);

    const sandbox = await app.inject({
      method: "PUT",
      url: "/api/admin/gateways/sandbox",
      headers: headers(),
      payload: { enabled: true, methods: ["pix"] },
    });
    expect(sandbox.statusCode).toBe(400);
    expect((sandbox.json() as { error: { code: string } }).error.code).toBe("invalid_provider");
  });

  it("GET /api/admin/integrations/health resume gateway/e-mail/frete (ADM-06)", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/integrations/health",
      headers: headers(),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      integrations: {
        database: { status: string };
        gateway: { status: string; enabledProviders: string[]; credentialFailures: unknown[] };
        email: { status: string; detail: string };
        shipping: { status: string; detail: string };
      };
    };
    expect(body.integrations.database.status).toBe("ok");
    // beforeEach limpou gateway_configs: nenhum habilitado neste estado.
    expect(body.integrations.gateway.enabledProviders).toEqual([]);
    expect(body.integrations.gateway.status).toBe("ok");
    expect(body.integrations.gateway.credentialFailures).toEqual([]);
    expect(["ok", "unhealthy"]).toContain(body.integrations.email.status);
    expect(typeof body.integrations.email.detail).toBe("string");
    expect(["ok", "degraded"]).toContain(body.integrations.shipping.status);
    expect(typeof body.integrations.shipping.detail).toBe("string");
  });

  it("saúde expõe falha de provedor: dead-letter de pagamento e erro pendente de frete (aceite backlog)", async () => {
    const provider = `healthdiag${RUN.replace(/[^a-z0-9]/gi, "").slice(-8).toLowerCase()}`;
    try {
      await db.insert(schema.paymentEvents).values([
        { provider, eventId: `evt-dl-1-${RUN}`, type: "pagamento_aprovado", payload: {}, deadLetter: true, lastError: "gateway_status_mismatch" },
        { provider, eventId: `evt-dl-2-${RUN}`, type: "pagamento_aprovado", payload: {}, deadLetter: true, lastError: "external_reference_mismatch" },
        { provider, eventId: `evt-ok-${RUN}`, type: "pagamento_aprovado", payload: {}, deadLetter: false },
      ]);
      await db.insert(schema.shippingWebhookEvents).values([
        { provider, eventId: `ship-err-${RUN}`, type: "posted", payload: {}, lastError: "shipment_not_found", attempts: 1 },
        { provider, eventId: `ship-ok-${RUN}`, type: "delivered", payload: {}, lastError: "shipment_not_found", attempts: 1, processedAt: new Date() },
      ]);
      const res = await app.inject({
        method: "GET",
        url: "/api/admin/integrations/health",
        headers: headers(),
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        integrations: {
          gateway: { status: string; detail: string; deadLetterEvents: number };
          shipping: { status: string; detail: string; failedWebhookEvents: number };
        };
      };
      // processedAt preenchido (ship-ok) não conta como pendente.
      expect(body.integrations.shipping.failedWebhookEvents).toBeGreaterThanOrEqual(1);
      expect(body.integrations.shipping.detail).toContain("webhook de frete com erro pendente");
      expect(body.integrations.gateway.deadLetterEvents).toBeGreaterThanOrEqual(2);
      expect(body.integrations.gateway.status).toBe("unhealthy");
      expect(body.integrations.gateway.detail).toContain("dead-letter");
    } finally {
      await db.delete(schema.paymentEvents).where(eq(schema.paymentEvents.provider, provider));
      await db.delete(schema.shippingWebhookEvents).where(eq(schema.shippingWebhookEvents.provider, provider));
    }
  });
});
