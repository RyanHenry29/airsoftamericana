// language: TSX, file: apps/store/src/app/[slug]/QuestionForm.tsx, target: Next.js App Router
// Formulário de pergunta (PDP-08): cliente logado pergunta antes de comprar;
// a pergunta nasce pendente e só aparece após moderação/resposta no admin.
"use client";

import { useState } from "react";
import { API_URL } from "../lib/store";

export function QuestionForm({ slug }: { slug: string }) {
  const [question, setQuestion] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (question.trim().length < 3) {
      setState("error");
      setMessage("Escreva sua pergunta com um pouco mais de detalhe.");
      return;
    }
    setState("sending");
    setMessage("");
    try {
      const res = await fetch(`${API_URL}/api/store/products/${encodeURIComponent(slug)}/questions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ question: question.trim() }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!res.ok) {
        setState("error");
        setMessage(
          res.status === 401
            ? "Entre na conta para perguntar."
            : (json.error?.message ?? "Não foi possível enviar a pergunta."),
        );
        return;
      }
      setState("done");
      setMessage("Pergunta enviada! Ela aparece aqui após a moderação e a resposta da loja.");
      setQuestion("");
    } catch {
      setState("error");
      setMessage("Erro de conexão. Tente de novo.");
    }
  }

  return (
    <form className="pdp__review-form" onSubmit={submit} noValidate aria-labelledby="question-form-title">
      <p className="pdp__review-form-title" id="question-form-title">Perguntar sobre este produto</p>
      <label className="sr-only" htmlFor="product-question">Sua pergunta</label>
      <textarea
        id="product-question"
        className="footer__input pdp__review-input"
        placeholder="Ex.: a bateria vem inclusa? Qual a autonomia?"
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        rows={3}
        maxLength={500}
        required
        aria-required="true"
      />
      <button type="submit" className="btn-primary" disabled={state === "sending"} style={{ minHeight: 44 }} aria-busy={state === "sending"}>
        {state === "sending" ? "Enviando…" : "Enviar pergunta"}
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
