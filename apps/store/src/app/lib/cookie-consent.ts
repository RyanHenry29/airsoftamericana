// language: TS, file: apps/store/src/app/lib/cookie-consent.ts, target: Next.js App Router
// Constantes do aviso de cookies. Fica num módulo neutro (sem "use client")
// porque o layout (servidor) precisa do valor literal da classe e da chave
// para montar o script inline que roda antes da primeira pintura.

/** Chave do aviso de cookies (localStorage + cookie de 1 ano). */
export const COOKIE_CONSENT_KEY = "aa_cookie_consent_v1";

/** Classe no <html> que esconde o aviso antes da primeira pintura. */
export const COOKIE_DISMISSED_CLASS = "aa-cookie-dismissed";

/** Rodapé → "Preferências de cookies" reabre o aviso para quem já escolheu. */
export const COOKIE_PREFS_EVENT = "aa:cookie-prefs";

export type CookieChoice = "accepted" | "rejected";

/**
 * Categorias granulares (backlog C9): essenciais são sempre ativos (sessão,
 * carrinho, segurança — sem eles a loja não funciona); a única categoria
 * opcional com código hoje é a medição de uso (analytics próprio, sem
 * provedor externo). O valor GRAVADO continua "accepted"/"rejected" porque
 * o script inline do layout (pré-pintura) só reconhece esses dois literais —
 * granularidade muda a escolha, não o formato de armazenamento:
 * analytics ligado -> "accepted"; desligado -> "rejected".
 */
export interface CookieCategories {
  analytics: boolean;
}

export function parseCookieChoice(value: string | null | undefined): CookieChoice | null {
  return value === "accepted" || value === "rejected" ? value : null;
}

export function categoriesForChoice(choice: CookieChoice | null): CookieCategories {
  return { analytics: choice === "accepted" };
}

export function choiceForCategories(categories: CookieCategories): CookieChoice {
  return categories.analytics ? "accepted" : "rejected";
}
