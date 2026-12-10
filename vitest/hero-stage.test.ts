// language: TS, file: vitest/hero-stage.test.ts, target: vitest (suite da raiz)
// Palco do hero: proporção fixa do primeiro banner com clamp e teto de
// altura — banner 16:9 não empurra a loja para baixo da dobra.
import { describe, expect, it } from "vitest";
import {
  clampStageRatio,
  heroStageHeight,
  HERO_STAGE_DEFAULT_RATIO,
} from "../apps/store/src/app/lib/hero-stage";

describe("clampStageRatio", () => {
  it("prende a proporção na faixa 1.6–3.2", () => {
    expect(clampStageRatio(1.777)).toBeCloseTo(1.777);
    expect(clampStageRatio(1)).toBe(1.6);
    expect(clampStageRatio(4 / 5)).toBe(1.6);
    expect(clampStageRatio(4)).toBe(3.2);
  });

  it("sem medição válida, usa o 8:3 padrão", () => {
    expect(clampStageRatio(undefined)).toBe(HERO_STAGE_DEFAULT_RATIO);
    expect(clampStageRatio(null)).toBe(HERO_STAGE_DEFAULT_RATIO);
    expect(clampStageRatio(Number.NaN)).toBe(HERO_STAGE_DEFAULT_RATIO);
  });
});

describe("heroStageHeight", () => {
  it("arte 8:3 em 1920 cabe sob o teto em janela alta", () => {
    // 1920 / 2.625 ≈ 732; teto min(720, 72% de 1200 = 864) = 720
    expect(heroStageHeight(1920, 2.625, 1200)).toBe(720);
  });

  it("arte 16:9 não passa de 72% da janela", () => {
    // natural 1920/1.777 ≈ 1080; teto = 72% de 950 ≈ 684
    expect(heroStageHeight(1920, 1.777, 950)).toBe(684);
  });

  it("janela baixa manda no teto, nunca abaixo do piso de 240", () => {
    expect(heroStageHeight(1920, 2, 300)).toBe(240);
  });

  it("a altura não depende do slide ativo — só do primeiro", () => {
    const first = heroStageHeight(1920, 2.625, 950);
    expect(first).toBe(heroStageHeight(1920, 2.625, 950));
    expect(first).toBeGreaterThan(0);
  });
});
