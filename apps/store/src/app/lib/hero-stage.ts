// language: TS, file: apps/store/src/app/lib/hero-stage.ts, target: Next.js App Router
// Palco do hero em números: proporção fixa a partir do PRIMEIRO banner (a
// altura não pula quando o carrossel troca de slide), sem altura em px —
// quem manda é a proporção da arte. No desktop a proporção é presa na faixa
// 1.6–3.2 (arte fora dela entra sobre o fundo desfoque dela mesma); no celular
// sem arte própria, a proporção da arte de desktop vale inteira e a arte é
// exibida completa (contain), nunca cortada.

/** Proporção padrão do palco antes de qualquer medição (8:3, arte ideal). */
export const HERO_STAGE_DEFAULT_RATIO = 8 / 3;
/** Faixa sã da proporção do palco no desktop. */
export const HERO_STAGE_MIN_RATIO = 1.6;
export const HERO_STAGE_MAX_RATIO = 3.2;

/** Proporção do palco desktop: a do primeiro banner, presa na faixa sã. */
export function clampStageRatio(ratio: number | null | undefined): number {
  if (ratio == null || !Number.isFinite(ratio) || ratio <= 0) return HERO_STAGE_DEFAULT_RATIO;
  return Math.min(HERO_STAGE_MAX_RATIO, Math.max(HERO_STAGE_MIN_RATIO, ratio));
}

/**
 * Proporção do palco no celular, derivada da imagem realmente usada:
 * com arte de celular própria, a proporção dela (faixa 0.6–1.6, padrão 4:5);
 * sem ela, a proporção da arte de desktop vale como veio (com guarda sã
 * 0.5–4 contra medição absurda) — o palco casa com a arte, que aparece
 * inteira em contain sobre o fundo desfoque, nunca cortada.
 */
export function clampMobileStageRatio(
  ratio: number | null | undefined,
  hasMobileArt: boolean,
): number {
  if (ratio == null || !Number.isFinite(ratio) || ratio <= 0) {
    return hasMobileArt ? 4 / 5 : 1.6;
  }
  if (hasMobileArt) return Math.min(1.6, Math.max(0.6, ratio));
  return Math.min(4, Math.max(0.5, ratio));
}
