/**
 * Teste de antifraude - SKILL.md item 5.6 e 7:
 * Testar as 7 regras DEFAULT, scores, níveis de risco (baixo/medio/alto).
 *
 * Importa o `assessRisk` REAL (apps/api/src/services/fraud.ts). Com
 * `fraud_rules` vazia, o serviço usa os DEFAULT_RULES (fraud.ts:27-35):
 *   failed_attempts        peso 25, threshold 3 (falhas >= 3 nas ultimas 24h)
 *   velocity_customer      peso 20, threshold 3 (pedidos >= 3 nas ultimas 24h)
 *   high_value             peso 15, threshold 200000 cents
 *   address_divergent      peso 15 (booleano)
 *   watchlist_hit          peso 40 (via tabela watchlist)
 *   no_cpf                 peso 10 (sem CPF)
 *   new_customer_high_value peso 20, threshold 150000 cents (priorOrders == 0)
 * Niveis: score >= 70 alto/bloquear, >= 30 medio/revisar, senao baixo/liberar.
 *
 * O Db fake abaixo representa apenas "tabelas vazias" (fraud_rules e
 * watchlist sem linhas) — nenhum peso/threshold e reimplementado aqui.
 */
import { describe, it, expect } from "vitest";
import { assessRisk, type FraudInput } from "../apps/api/src/services/fraud";
import type { Db } from "../apps/api/src/db/index";

function emptyDb(): Db {
  // assessRisk faz `await db.select().from(schema.fraudRules)` e, com a
  // regra de watchlist ativa, `await db.select({...}).from(schema.watchlist)`.
  // Linhas vazias => fallback DEFAULT_RULES e nenhum hit de watchlist.
  return {
    select: () => ({ from: () => Promise.resolve([]) }),
  } as unknown as Db;
}

function input(overrides: Partial<FraudInput>): FraudInput {
  return {
    orderId: "test-1",
    customerId: "cust-1",
    customerEmail: "test@test.com",
    customerCpf: "12345678901",
    totalCents: 10000,
    ip: "127.0.0.1",
    deviceFingerprint: "device-1",
    priorOrdersLast24h: 0,
    failedAttemptsLast24h: 0,
    addressDivergent: false,
    ...overrides,
  };
}

describe("Fraud Risk Assessment", () => {
  it("should classify low risk for normal purchase", async () => {
    const result = await assessRisk(emptyDb(), input({}));

    expect(result.score).toBe(0);
    expect(result.level).toBe("baixo");
    expect(result.action).toBe("liberar");
    expect(result.reasons).toEqual([]);
  });

  it("should classify high risk for multiple red flags", async () => {
    const result = await assessRisk(
      emptyDb(),
      input({
        orderId: "test-2",
        customerId: "cust-2",
        customerCpf: "", // no_cpf (+10)
        totalCents: 500000, // high_value (+15) e new_customer_high_value (+20, priorOrders == 0)
        failedAttemptsLast24h: 3, // failed_attempts (+25, threshold >= 3)
        addressDivergent: true, // address_divergent (+15)
      }),
    );

    // 25 + 15 + 15 + 10 + 20 = 85 >= 70
    expect(result.score).toBe(85);
    expect(result.level).toBe("alto");
    expect(result.action).toBe("bloquear");
    expect(result.reasons.map((r) => r.key)).toEqual([
      "failed_attempts",
      "high_value",
      "address_divergent",
      "no_cpf",
      "new_customer_high_value",
    ]);
  });

  it("should classify medium risk for velocity", async () => {
    const result = await assessRisk(
      emptyDb(),
      input({
        orderId: "test-3",
        customerId: "cust-3",
        priorOrdersLast24h: 5, // velocity_customer (+20, threshold >= 3)
        failedAttemptsLast24h: 3, // failed_attempts (+25, threshold >= 3)
      }),
    );

    // 25 + 20 = 45 -> medio (30..69)
    expect(result.score).toBe(45);
    expect(result.level).toBe("medio");
    expect(result.action).toBe("revisar");
    expect(result.reasons.map((r) => r.key)).toEqual(["failed_attempts", "velocity_customer"]);
  });
});
