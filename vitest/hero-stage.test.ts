// language: TS, file: vitest/hero-stage.test.ts, target: vitest (suite da raiz)
// Palco do hero: proporção fixa do primeiro banner, sem altura em px — a
// altura vem da proporção da arte; o palco não pula na troca de slide.
import { describe, expect, it } from "vitest";
import {
  clampMobileStageRatio,
  clampStageRatio,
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

describe("clampMobileStageRatio", () => {
  it("sem arte de celular, a proporção da arte de desktop vale inteira (contain sem corte)", () => {
    expect(clampMobileStageRatio(1.777, false)).toBeCloseTo(1.777);
    expect(clampMobileStageRatio(2.625, false)).toBeCloseTo(2.625);
    expect(clampMobileStageRatio(1.2, false)).toBeCloseTo(1.2);
    expect(clampMobileStageRatio(0.8, false)).toBeCloseTo(0.8);
  });

  it("sem arte de celular, medição absurda é presa na guarda sã 0.5–4", () => {
    expect(clampMobileStageRatio(10, false)).toBe(4);
    expect(clampMobileStageRatio(0.2, false)).toBe(0.5);
  });

  it("com arte de celular, a proporção dela manda (4:5 fica 4:5)", () => {
    expect(clampMobileStageRatio(0.8, true)).toBeCloseTo(0.8);
    expect(clampMobileStageRatio(0.5, true)).toBe(0.6);
    expect(clampMobileStageRatio(2, true)).toBe(1.6);
  });

  it("sem medição, o padrão depende de haver arte própria", () => {
    expect(clampMobileStageRatio(undefined, true)).toBeCloseTo(4 / 5);
    expect(clampMobileStageRatio(undefined, false)).toBe(1.6);
  });
});
