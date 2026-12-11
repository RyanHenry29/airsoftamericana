// language: TS, file: apps/store/src/app/lib/analytics.ts, target: Next.js App Router
// Eventos de primeira parte (SEO-06): só com consentimento de cookies aceito.
// Sem provedor externo carregado — os eventos vão para window.dataLayer,
// prontos para um GTM/Analytics futuro quando o lojista decidir a ferramenta.
import { COOKIE_CONSENT_KEY } from "./cookie-consent";

declare global {
  interface Window {
    dataLayer?: Array<Record<string, unknown>>;
  }
}

export function consentAccepted(): boolean {
  try {
    return window.localStorage.getItem(COOKIE_CONSENT_KEY) === "accepted";
  } catch {
    return false;
  }
}

export function trackEvent(name: string, data?: Record<string, unknown>): void {
  try {
    if (!consentAccepted()) return;
    window.dataLayer = window.dataLayer ?? [];
    window.dataLayer.push({ event: name, ...data });
  } catch {
    // telemetria nunca pode derrubar a loja
  }
}
