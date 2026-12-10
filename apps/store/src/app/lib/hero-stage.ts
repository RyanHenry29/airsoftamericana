// language: TS, file: apps/store/src/app/lib/hero-stage.ts, target: Next.js App Router
// Palco do hero em números: proporção fixa a partir do PRIMEIRO banner
// (a altura não pula quando o carrossel troca de slide) e teto de altura
// para a arte nunca empurrar a loja para baixo da dobra.

/** Proporção padrão do palco antes de qualquer medição (8:3, arte ideal). */
export const HERO_STAGE_DEFAULT_RATIO = 8 / 3;
/** Faixa sã da proporção do palco no desktop. */
export const HERO_STAGE_MIN_RATIO = 1.6;
export const HERO_STAGE_MAX_RATIO = 3.2;
/** Teto absoluto do palco desktop, em px de viewport. */
export const HERO_STAGE_MAX_HEIGHT_PX = 720;
/** Teto relativo: o palco nunca passa de 72% da altura da janela. */
export const HERO_STAGE_MAX_VH = 0.72;

/** Proporção do palco: a do primeiro banner, presa na faixa sã. */
export function clampStageRatio(ratio: number | null | undefined): number {
  if (ratio == null || !Number.isFinite(ratio) || ratio <= 0) return HERO_STAGE_DEFAULT_RATIO;
  return Math.min(HERO_STAGE_MAX_RATIO, Math.max(HERO_STAGE_MIN_RATIO, ratio));
}

/**
 * Proporção do palco no celular, derivada da imagem realmente usada:
 * com arte de celular própria, a proporção dela (faixa 0.6–1.6); sem ela,
 * a da arte de desktop presa entre 1:1 e 1.6:1 — a arte aparece inteira
 * em contain, com fundo desfoque nas faixas, nunca cortada em cover.
 */
export function clampMobileStageRatio(
  ratio: number | null | undefined,
  hasMobileArt: boolean,
): number {
  if (ratio == null || !Number.isFinite(ratio) || ratio <= 0) {
    return hasMobileArt ? 4 / 5 : 1.6;
  }
  const min = hasMobileArt ? 0.6 : 1;
  return Math.min(1.6, Math.max(min, ratio));
}

/**
 * Altura do palco desktop: largura / proporção, sem passar do teto
 * min(72vh, 720px). Arte mais alta que o teto entra em contain sobre o
 * fundo desfoque dela mesma — inteira, sem corte.
 */
export function heroStageHeight(
  width: number,
  firstRatio: number | null | undefined,
  viewportHeight: number,
): number {
  const natural = width / clampStageRatio(firstRatio);
  const cap = Math.min(HERO_STAGE_MAX_HEIGHT_PX, Math.max(240, viewportHeight * HERO_STAGE_MAX_VH));
  return Math.round(Math.min(natural, cap));
}
