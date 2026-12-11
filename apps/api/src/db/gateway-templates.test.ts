// language: TS, file: apps/api/src/db/gateway-templates.test.ts, target: vitest + PGlite
// Templates de gateway: seed idempotente DESABILITADO e ativação com
// credencial CIFRADA (round-trip por decryptCredentials, nunca base64).
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "./index.js";
import { migrate } from "./migrate.js";
import { seedGatewayTemplates, activateGateway } from "./gateway-templates.js";
import { decryptCredentials } from "../services/payments/types.js";

let db: any;
const PROVIDERS = ["pagbank", "mercadopago", "custom_gateway"];

async function clearGatewayRows() {
  // O seed só insere com a tabela vazia: limpa tudo (outras suítes semeiam
  // o sandbox delas nos próprios setups).
  await db.delete(schema.gatewayConfigs);
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

beforeEach(async () => {
  await clearGatewayRows();
});

describe("seed de templates de gateway", () => {
  it("insere os templates desabilitados, pagbank como default, sem credenciais", async () => {
    await seedGatewayTemplates(db);
    const rows = await db.select().from(schema.gatewayConfigs);
    const mine = rows.filter((r: any) => PROVIDERS.includes(r.provider));
    expect(mine).toHaveLength(3);
    for (const row of mine) {
      expect(row.enabled).toBe(false);
      expect(row.credentialsEncrypted).toBeNull();
    }
    expect(mine.find((r: any) => r.provider === "pagbank")?.isDefault).toBe(true);

    // Idempotente: segunda chamada não duplica (unique por provider + guarda).
    await seedGatewayTemplates(db);
    const again = (await db.select().from(schema.gatewayConfigs)).filter((r: any) =>
      PROVIDERS.includes(r.provider),
    );
    expect(again).toHaveLength(3);
  });

  it("activateGateway cifra: round-trip lê de volta e o blob não expõe o segredo", async () => {
    await seedGatewayTemplates(db);
    await activateGateway(db, "custom_gateway", {
      baseUrl: "https://gw.example.test",
      apiKey: "segredo-super-secreto",
    });

    const [row] = await db
      .select()
      .from(schema.gatewayConfigs)
      .where(eq(schema.gatewayConfigs.provider, "custom_gateway"));
    expect(row.enabled).toBe(true);
    expect(String(row.credentialsEncrypted)).not.toContain("segredo-super-secreto");
    expect(String(row.credentialsEncrypted)).not.toContain(
      Buffer.from(JSON.stringify({ baseUrl: "https://gw.example.test", apiKey: "segredo-super-secreto" })).toString("base64"),
    );

    const creds = decryptCredentials(row);
    expect(creds.baseUrl).toBe("https://gw.example.test");
    expect(creds.apiKey).toBe("segredo-super-secreto");
  });
});
