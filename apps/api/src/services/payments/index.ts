// language: TS, file: apps/api/src/services/payments/index.ts, target: Fastify 5
/**
 * Registro de adapters de pagamento.
 *
 * Um provider com credencial cifrada ilegível NÃO derruba o processo: a
 * falha é registrada na auditoria, o provider é marcado como indisponível e
 * os outros continuam funcionando. Quando o provider quebrado é o escolhido,
 * o checkout responde 503 "gateway indisponível" — nunca "não configurado".
 */
import { registerAdapter, markCredentialFailure, clearCredentialFailure, decryptCredentials, loadGatewayConfig, SANDBOX_PROVIDER, isProductionApi } from "./types.js";
import { SandboxAdapter } from "./sandbox.js";
import { MercadoPagoAdapter } from "./mercadopago.js";
import { PagBankAdapter } from "./pagbank.js";
import { CieloAdapter } from "./cielo.js";
import { GenericPaymentAdapter } from "./generic-adapter.js";
import { config } from "../../config.js";
import { audit } from "../../lib/audit.js";
import { gatewayConfigs } from "../../db/schema.js";

/** Linha de gateway_config no formato esperado por decryptCredentials. */
type GatewayRow = Parameters<typeof decryptCredentials>[0];
import { eq } from "drizzle-orm";
import type { Db } from "../../db/index.js";

export async function initAdapters(db: Db): Promise<void> {
  // Gateway sandbox existe APENAS na suíte de testes (in-memory, sem rede).
  // Na operação real (dev, loja, admin, produção) ele nunca é registrado:
  // pagamento de verdade usa um provedor real configurado pelo lojista.
  if (process.env.NODE_ENV === "test") {
    registerAdapter(new SandboxAdapter());
  }

  const mpRow = await loadGatewayConfig(db, "mercadopago");
  if (mpRow && mpRow.enabled) {
    try {
      const creds = decryptCredentials(mpRow);
      const token = creds.accessToken ?? creds.MERCADOPAGO_ACCESS_TOKEN;
      // Segredo do WEBHOOK (credencial separada do access token): sem ele a
      // assinatura das notificações não pode ser conferida — o adapter
      // recusa toda notificação (falha fechada) até o lojista configurá-lo.
      const webhookSecret = creds.webhookSecret ?? creds.MERCADOPAGO_WEBHOOK_SECRET ?? "";
      if (token) {
        registerAdapter(new MercadoPagoAdapter(token, webhookSecret));
        clearCredentialFailure("mercadopago");
      }
    } catch (error) {
      await recordCredentialFailure(db, "mercadopago", error);
    }
  } else if (config.MERCADOPAGO_ACCESS_TOKEN) {
    registerAdapter(new MercadoPagoAdapter(config.MERCADOPAGO_ACCESS_TOKEN, config.MERCADOPAGO_WEBHOOK_SECRET ?? ""));
  }

  const pgRow = await loadGatewayConfig(db, "pagbank");
  if (pgRow && pgRow.enabled) {
    try {
      const creds = decryptCredentials(pgRow as GatewayRow);
      const key = creds.apiKey ?? creds.PAGBANK_API_KEY;
      const accountId = creds.accountId ?? creds.MERCHANT_ACCOUNT_ID;
      if (key) {
        // NOTA: o PagBankAdapter em produção (pagbank.ts) recebe só a apiKey.
        // accountId/environment/baseUrl das credenciais são ignorados por ele;
        // migrar para o pagbank-adapter.ts (novo) exige teste de protocolo.
        void accountId;
        registerAdapter(new PagBankAdapter(key));
        clearCredentialFailure("pagbank");
      }
    } catch (error) {
      await recordCredentialFailure(db, "pagbank", error);
    }
  } else if (config.PAGBANK_API_KEY) {
    registerAdapter(new PagBankAdapter(config.PAGBANK_API_KEY));
  }

  const clRow = await loadGatewayConfig(db, "cielo");
  if (clRow && clRow.enabled) {
    try {
      const creds = decryptCredentials(clRow);
      if (creds.merchantId && creds.merchantKey) {
        // AUD-02: ambiente do adapter vem da configuração do gateway
        // (campo "environment": "sandbox" | "production"). Em produção,
        // adapter apontando para sandbox da Cielo é recusado — endpoint
        // errado é pagamento que não existe de verdade.
        const env = creds.environment === "sandbox" || creds.environment === "production"
          ? creds.environment
          : isProductionApi()
            ? "production"
            : "sandbox";
        if (isProductionApi() && env === "sandbox") {
          throw new Error(
            "Cielo configurada para ambiente sandbox em produção — recusado (AUD-02).",
          );
        }
        registerAdapter(new CieloAdapter(creds.merchantId, creds.merchantKey, env));
        clearCredentialFailure("cielo");
      }
    } catch (error) {
      await recordCredentialFailure(db, "cielo", error);
    }
  } else if (config.CIELO_CLIENT_ID && config.CIELO_CLIENT_SECRET) {
    registerAdapter(
      new CieloAdapter(
        config.CIELO_CLIENT_ID,
        config.CIELO_CLIENT_SECRET,
        isProductionApi() ? "production" : "sandbox",
      ),
    );
  }

  // ---------------------------------------------------------------- Gateways genéricos (universal)
  // Carrega TODOS os gateways que não têm adapter especializado
  const allGateways = await db.select().from(gatewayConfigs).where(eq(gatewayConfigs.enabled, true));
  for (const gwRow of allGateways) {
    if (["mercadopago", "pagbank", "cielo", "sandbox"].includes(gwRow.provider)) continue;
    
    try {
      const creds = decryptCredentials(gwRow as GatewayRow);

      // AUD-02: em produção, rejeitar sandbox (ambiente mora nas credenciais).
      if (isProductionApi() && creds.environment === "sandbox") {
        throw new Error(`Provider "${gwRow.provider}" configurado para sandbox em produção — recusado (AUD-02).`);
      }
      // Sem baseUrl/apiKey o adapter não tem como chamar o provedor: não
      // registra (mesmo padrão de MP/PagBank — "não configurado", não 503 confuso).
      if (!creds.baseUrl || !(creds.apiKey ?? creds.token)) continue;
      const g = gwRow as any;
      // Credenciais cifradas são Record<string,string>: mappings vêm como
      // JSON serializado — parseia quando houver objeto, senão undefined.
      const asRecord = (v: string | undefined): Record<string, string> | undefined => {
        if (!v) return undefined;
        try {
          const p = JSON.parse(v) as unknown;
          return p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, string>) : undefined;
        } catch {
          return undefined;
        }
      };
      const asUnknownRecord = (v: string | undefined): Record<string, unknown> | undefined => {
        if (!v) return undefined;
        try {
          const p = JSON.parse(v) as unknown;
          return p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>) : undefined;
        } catch {
          return undefined;
        }
      };
      registerAdapter(new GenericPaymentAdapter(g.provider, {
        baseUrl: creds.baseUrl ?? "",
        apiKey: creds.apiKey ?? creds.token ?? "",
        accountId: creds.accountId ?? "",
        // Fail-closed: sem métodos configurados, o adapter não suporta
        // meio nenhum (nunca assumir todos os métodos por padrão).
        supportedMethods: Array.isArray(g.methods)
          ? g.methods.map(String)
          : [],
        createPaymentPath: creds.createPaymentPath,
        capturePath: creds.capturePath,
        refundPath: creds.refundPath,
        queryPath: creds.queryPath,
        queryByOrderPath: creds.queryByOrderPath,
        statusField: creds.statusField,
        orderIdField: creds.orderIdField,
        apiKeyHeader: creds.apiKeyHeader,
        mapRequestFields: asRecord(creds.mapRequestFields),
        responseMapping: asRecord(creds.responseMapping),
        statusMapping: asRecord(creds.statusMapping),
        webhookPayloadTemplate: asRecord(creds.webhookPayloadTemplate),
        webhookEventTypeField: creds.webhookEventTypeField,
        pixOptions: asUnknownRecord(creds.pixOptions),
        webhookSignatureHeader: creds.webhookSignatureHeader ?? "x-signature",
        // Só o segredo de webhook: apiKey nunca serve de fallback — sem
        // webhookSecret, o adapter recusa toda assinatura (fail-closed).
        webhookSecret: creds.webhookSecret,
      }));
      clearCredentialFailure(gwRow.provider);
    } catch (error) {
      await recordCredentialFailure(db, gwRow.provider, error);
    }
  }
}

/** Falha de decifragem: auditoria + marcador de indisponibilidade. */
async function recordCredentialFailure(db: Db, provider: string, error: unknown): Promise<void> {
  const reason = error instanceof Error ? error.message : String(error);
  markCredentialFailure(provider, reason);
  try {
    await audit(db, {
      action: "gateway.credentials.unavailable",
      entity: "gateway_configs",
      entityId: provider,
      actorLabel: "system",
      after: { provider, reason },
    });
  } catch {
    // A auditoria é best-effort: a indisponibilidade do gateway já está
    // sinalizada pelo marcador em memória.
  }
}