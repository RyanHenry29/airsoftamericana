// language: TSX, file: apps/store/src/app/[slug]/ReviewForm.tsx, target: Next.js App Router
// Formulário de avaliação (PDP-04): só comprador logado envia; a avaliação
// nasce pendente e só aparece na página após moderação no admin.
"use client";

import { useEffect, useState } from "react";
import { API_URL } from "../lib/store";

export function ReviewForm({ slug }: { slug: string }) {
  const [rating, setRating] = useState(0);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [message, setMessage] = useState("");
  // Elegibilidade por produto (resposta do GET com sessão): só quem tem
  // pedido ENTREGUE contendo ESTE produto pode avaliar este produto.
  const [gate, setGate] = useState<{ eligible: boolean; alreadyReviewed: boolean } | null>(null);
  const [gateChecked, setGateChecked] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`${API_URL}/api/store/products/${encodeURIComponent(slug)}/reviews`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!alive) return;
        setGate(j?.viewer ?? null);
        setGateChecked(true);
      })
      .catch(() => {
        // Falha de rede: fail-open para o comportamento antigo (o servidor
        // continua sendo quem decide no envio).
        if (!alive) return;
        setGate({ eligible: true, alreadyReviewed: false });
        setGateChecked(true);
      });
    return () => { alive = false; };
  }, [slug]);

  const locked = !gateChecked || !gate?.eligible || gate.alreadyReviewed;
  const gateHint = !gateChecked
    ? "Verificando sua compra…"
    : gate?.alreadyReviewed
      ? "Você já avaliou este produto — obrigado pela contribuição!"
      : !gate
        ? "Só quem comprou e recebeu este produto pode avaliar. Entre na sua conta para continuar."
        : !gate.eligible
          ? "Você ainda não comprou e recebeu este produto. Assim que a entrega confirmar, a avaliação é liberada aqui."
          : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (rating < 1) {
      setState("error");
      setMessage("Escolha uma nota de 1 a 5.");
      return;
    }
    if (body.trim().length < 3) {
      setState("error");
      setMessage("Escreva um pouco sobre o produto.");
      return;
    }
    setState("sending");
    setMessage("");
    try {
      const res = await fetch(`${API_URL}/api/store/products/${encodeURIComponent(slug)}/reviews`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ rating, title: title.trim() || undefined, body: body.trim() }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!res.ok) {
        setState("error");
        setMessage(
          res.status === 401
            ? "Entre na conta para avaliar."
            : (json.error?.message ?? "Não foi possível enviar a avaliação."),
        );
        return;
      }
      setState("done");
      setMessage("Avaliação enviada! Ela aparece aqui após a moderação.");
      setRating(0);
      setTitle("");
      setBody("");
    } catch {
      setState("error");
      setMessage("Erro de conexão. Tente de novo.");
    }
  }

  return (
    <form className="pdp__review-form" onSubmit={submit} noValidate>
      <p className="pdp__review-form-title">Avaliar este produto</p>
      {gateHint ? (
        <p className="pdp__review-hint" role="status">{gateHint}</p>
      ) : null}
      <div className="pdp__stars" role="radiogroup" aria-label="Sua nota de 1 a 5">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={rating === n}
            aria-label={`Nota ${n}`}
            className={`pdp__star${rating >= n ? " is-on" : ""}`}
            disabled={locked}
            onClick={() => setRating(n)}
          >
            <span aria-hidden="true">★</span>
          </button>
        ))}
      </div>
      <label className="sr-only" htmlFor="review-title">Título da avaliação (opcional)</label>
      <input
        id="review-title"
        className="footer__input pdp__review-input"
        type="text"
        placeholder="Título (opcional)"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        disabled={locked}
        maxLength={120}
      />
      <label className="sr-only" htmlFor="review-body">Sua avaliação</label>
      <textarea
        id="review-body"
        className="footer__input pdp__review-input"
        placeholder="Como foi o produto?"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        disabled={locked}
        rows={3}
        required
      />
      <button type="submit" className="btn-primary" disabled={state === "sending" || locked}>
        {state === "sending" ? "Enviando…" : "Enviar avaliação"}
      </button>
      {state === "done" && (
        <p className="pcard-notify__msg" role="status">{message}</p>
      )}
      {state === "error" && (
        <p className="pcard-notify__msg" role="alert">{message}</p>
      )}
    </form>
  );
}
