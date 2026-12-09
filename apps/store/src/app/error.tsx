"use client";

import Link from "next/link";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="page-shell" style={{ padding: "4rem 1.5rem", textAlign: "center" }}>
      <h1 className="font-display" style={{ fontSize: "1.75rem", marginBottom: "0.5rem" }}>Ocorreu um erro</h1>
      <p style={{ color: "var(--muted-foreground)", marginBottom: "1.5rem" }}>
        Tente novamente. Se persistir, volte ao início ou fale com o atendimento.
      </p>
      <div style={{ display: "flex", gap: "0.75rem", justifyContent: "center", flexWrap: "wrap" }}>
        <button type="button" onClick={reset} className="btn-primary">Tentar novamente</button>
        <Link href="/" className="btn-secondary">Voltar ao início</Link>
      </div>
    </main>
  );
}
