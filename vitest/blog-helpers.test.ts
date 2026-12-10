// language: TS, file: vitest/blog-helpers.test.ts, target: vitest (suite da raiz)
// Helpers puros do blog editorial, na interface pública do módulo:
// formatPostDate nunca devolve "Invalid Date" e paragraphs quebra só em
// linha em branco, sem HTML cru. Esperados literais do contrato visível.
import { describe, it, expect } from "vitest";
import { formatPostDate, paragraphs } from "../apps/store/src/app/lib/blog";

describe("formatPostDate", () => {
  it("entrada vazia vira string vazia", () => {
    expect(formatPostDate(null)).toBe("");
    expect(formatPostDate(undefined)).toBe("");
    expect(formatPostDate("")).toBe("");
  });

  it("data inválida vira string vazia, nunca texto de erro", () => {
    expect(formatPostDate("não é uma data")).toBe("");
  });

  it("data válida sai na data civil certa em pt-BR (numérica ou longa, conforme o ICU)", () => {
    // Meio-dia UTC: o dia civil não vira nos fusos comuns das Américas/Europa.
    // O contrato é a data certa legível em pt-BR — builds de Node/ICU variam
    // entre "10/12/2026" e "10 de dezembro de 2026", as duas estão corretas.
    for (const iso of ["2026-12-10T15:00:00Z", "2026-01-05T15:00:00Z"]) {
      const d = new Date(iso);
      const numeric = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
      const long = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });
      expect([numeric, long]).toContain(formatPostDate(iso));
    }
  });
});

describe("paragraphs", () => {
  it("quebra em linha em branco e apara cada parágrafo", () => {
    expect(paragraphs("Primeiro.\n\nSegundo.")).toEqual(["Primeiro.", "Segundo."]);
    expect(paragraphs("  Primeiro.  \n\n  Segundo.  ")).toEqual(["Primeiro.", "Segundo."]);
  });

  it("aceita CRLF e várias linhas em branco seguidas", () => {
    expect(paragraphs("Um.\r\n\r\nDois.")).toEqual(["Um.", "Dois."]);
    expect(paragraphs("Um.\n\n\n\nDois.")).toEqual(["Um.", "Dois."]);
  });

  it("linha simples interna não quebra o parágrafo", () => {
    expect(paragraphs("linha um\nlinha dois\n\noutro")).toEqual(["linha um\nlinha dois", "outro"]);
  });

  it("conteúdo vazio ou só espaços gera lista vazia", () => {
    expect(paragraphs("")).toEqual([]);
    expect(paragraphs("  \n\n  ")).toEqual([]);
  });
});
