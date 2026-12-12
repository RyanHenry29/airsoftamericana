// language: TS, file: apps/api/src/cli/enrich-weights.test.ts, target: vitest
// Extração de peso das fichas públicas: padrões reais vistos nas descrições
// importadas (milhar pt-BR, gramas antes do número, decimais "0,620g",
// itens pequenos) e guardas contra falso-positivo (gatilho, por unidade).
import { describe, it, expect } from "vitest";
import { extractWeightGrams } from "./enrich-weights-from-specs.js";

describe("extractWeightGrams", () => {
  it("casos já cobertos seguem iguais", () => {
    expect(extractWeightGrams("Peso: 665 Gramas")?.grams).toBe(665);
    expect(extractWeightGrams("Peso (g): 1950")?.grams).toBe(1950);
    expect(extractWeightGrams("Peso: 2,5 kg")?.grams).toBe(2500);
  });

  it("milhar pt-BR com ponto e com vírgula (unidade gramas)", () => {
    expect(extractWeightGrams("Peso (g): 1.950")?.grams).toBe(1950);
    expect(extractWeightGrams("Peso: 2,800 GRAMAS")?.grams).toBe(2800);
    expect(extractWeightGrams("Peso total: 3.200 gramas")?.grams).toBe(3200);
  });

  it("unidade antes do número e itens pequenos", () => {
    expect(extractWeightGrams("Peso em gramas:2.820")?.grams).toBe(2820);
    expect(extractWeightGrams("Peso líquido: 10g")?.grams).toBe(10);
    expect(extractWeightGrams("Peso: 34 gramas")?.grams).toBe(34);
  });

  it("decimal tipo-kg rotulado em gramas (0,620g = 620g)", () => {
    expect(extractWeightGrams("Peso: 0,620g")?.grams).toBe(620);
    expect(extractWeightGrams("Peso total: 0,799g")?.grams).toBe(799);
  });

  it("unidades alternativas reais das fichas: gr e oz", () => {
    expect(extractWeightGrams("Peso: 0,150gr")?.grams).toBe(150);
    expect(extractWeightGrams("Peso: 11,1 oz")?.grams).toBe(315);
    expect(extractWeightGrams("Weight: 8 oz")?.grams).toBe(227);
  });

  it("entidade HTML entre 'peso' e o número não quebra o padrão (ficha legada real)", () => {
    // Snippet real do legado: mira Armadillo "Peso &#8211; 392g (com montagem)".
    expect(extractWeightGrams("Peso &#8211; 392g (com montagem)")?.grams).toBe(392);
    expect(extractWeightGrams("Peso&#8211; 850 gramas")?.grams).toBe(850);
  });

  it("valores absurdos continuam fora (typos 400Kg/2340kg)", () => {
    expect(extractWeightGrams("Peso: 400Kg")).toBeNull();
    expect(extractWeightGrams("Peso: 2340kg")).toBeNull();
  });

  it("não extrai peso do gatilho nem peso unitário (cada)", () => {
    expect(extractWeightGrams("Peso do gatilho: 2 kg")).toBeNull();
    expect(extractWeightGrams("Peso: 0.25g (cada)")).toBeNull();
    expect(extractWeightGrams("modo de disparo semi-automático")).toBeNull();
  });
});
