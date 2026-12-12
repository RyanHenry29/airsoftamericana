// language: TSX, file: apps/store/src/app/components/CookiePrefsButton.tsx, target: Next.js App Router
// Ilha client mínima do botão "Preferências de cookies" do rodapé: só o
// onClick que reabre o aviso de consentimento. O resto do Footer é servidor.
"use client";

import { COOKIE_PREFS_EVENT } from "../lib/cookie-consent";

export function CookiePrefsButton() {
  return (
    <button
      type="button"
      className="footer__link footer__link--button"
      onClick={() => window.dispatchEvent(new Event(COOKIE_PREFS_EVENT))}
    >
      Preferências de cookies
    </button>
  );
}
