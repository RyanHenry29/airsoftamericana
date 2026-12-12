// language: TSX, file: apps/store/src/app/components/NewsletterForm.tsx, target: Next.js App Router
// Ilha client da newsletter do rodapé: estado do e-mail, submit e mensagens.
// O restante do Footer é Server Component (ver Footer.tsx).
"use client";

import { useState } from "react";

export function NewsletterForm() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState(false);
  const [error, setError] = useState("");

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/newsletter", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, source: "footer" }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!res.ok) {
        setError(json.error?.message ?? "Não foi possível cadastrar seu e-mail.");
        return;
      }
      setOk(true);
    } catch {
      setError("Erro de conexão. Tente novamente em instantes.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form className="footer__newsletter" onSubmit={onSubmit} noValidate>
        <label className="sr-only" htmlFor="footer-newsletter-email">
          E-mail
        </label>
        <input
          id="footer-newsletter-email"
          type="email"
          required
          className="footer__input"
          placeholder="seu e-mail"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-label="Seu e-mail"
        />
        <button type="submit" className="footer__btn" disabled={busy}>
          {busy ? "Enviando..." : "Cadastrar"}
        </button>
      </form>
      {error && (
        <p className="footer__error" role="alert">
          {error}
        </p>
      )}
      {ok && (
        <div className="footer__ok-toast" role="status" aria-live="polite">
          <p className="newsletter-ok">Feito. A gente avisa quando entrar novidade.</p>
        </div>
      )}
    </>
  );
}
