// language: TSX, file: apps/admin/src/app/(panel)/questions/page.tsx, target: Next.js App Router
// Moderação de perguntas (PDP-08): nasce pendente; aprovar publica e pode
// gravar junto a resposta da loja, que aparece na página do produto.
"use client";

import { useCallback, useEffect, useState } from "react";
import { adminJson, messageOf } from "../../../lib/api";
import { useGateRedirect } from "../../../lib/useGate";

type ProductQuestion = {
  id: string;
  question: string;
  answer: string | null;
  status: string;
  createdAt: string;
  productName: string;
  productSlug: string;
  customerName: string;
  customerEmail: string;
};

const STATUS_LABEL: Record<string, string> = {
  pendente: "Pendente",
  aprovado: "Aprovada",
  rejeitado: "Rejeitada",
};

export default function QuestionsPage() {
  const [items, setItems] = useState<ProductQuestion[]>([]);
  const [status, setStatus] = useState("pendente");
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  useGateRedirect(failure);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const json = (await adminJson(`/api/admin/questions?status=${status}`)) as { questions?: ProductQuestion[] };
      setItems(json.questions ?? []);
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao carregar perguntas."));
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function moderate(id: string, next: "aprovado" | "rejeitado", withAnswer: boolean) {
    const answer = withAnswer ? (answers[id] ?? "").trim() : "";
    if (withAnswer && !answer) {
      setError("Escreva a resposta ou aprove sem responder.");
      return;
    }
    setBusyId(id);
    setError("");
    setNotice("");
    try {
      await adminJson(`/api/admin/questions/${id}/moderate`, {
        method: "PATCH",
        body: JSON.stringify({ status: next, ...(answer ? { answer } : {}) }),
      });
      setNotice(
        next === "rejeitado"
          ? "Pergunta rejeitada."
          : answer
            ? "Pergunta aprovada com resposta publicada."
            : "Pergunta aprovada e publicada.",
      );
      await load();
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao moderar pergunta."));
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <main className="px-6 pb-24">
        <p className="font-mono text-xs text-[#666]" role="status">Carregando perguntas…</p>
      </main>
    );
  }

  return (
    <main className="px-6 pb-24">
      <div className="admin-section-head">
        <div>
          <span className="admin-section-head__kicker">Produtos</span>
          <h1 className="admin-section-head__title">Perguntas e respostas</h1>
          <p className="admin-section-head__subtitle">Só aparece na loja o que está aprovado. Responda junto da aprovação para a resposta sair na página do produto.</p>
        </div>
      </div>

      {error ? (
        <p className="admin-notice admin-notice--err" role="alert">{error}</p>
      ) : null}
      {notice ? (
        <p className="admin-notice admin-notice--ok" role="status">{notice}</p>
      ) : null}

      <div className="field mb-6" style={{ maxWidth: 240 }}>
        <label htmlFor="pq-status">Status</label>
        <select id="pq-status" className="select w-full" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="pendente">Pendentes</option>
          <option value="aprovado">Aprovadas</option>
          <option value="rejeitado">Rejeitadas</option>
        </select>
      </div>

      {items.length === 0 ? (
        <div className="admin-empty">
          <p className="text-[#666] font-mono text-xs">Nenhuma pergunta {STATUS_LABEL[status]?.toLowerCase() ?? ""}.</p>
        </div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Produto</th>
                <th>Cliente</th>
                <th>Pergunta</th>
                <th>Data</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {items.map((q) => (
                <tr key={q.id}>
                  <td>{q.productName}</td>
                  <td>{q.customerName}<br />{q.customerEmail}</td>
                  <td>
                    {q.question}
                    {q.answer ? (
                      <>
                        <br />
                        <strong>Resposta da loja:</strong> {q.answer}
                      </>
                    ) : null}
                    {q.status === "pendente" ? (
                      <>
                        <br />
                        <label className="sr-only" htmlFor={`pq-answer-${q.id}`}>Resposta da loja (opcional)</label>
                        <textarea
                          id={`pq-answer-${q.id}`}
                          className="footer__input"
                          style={{ width: "100%", minWidth: 220, marginTop: 8 }}
                          rows={2}
                          maxLength={2000}
                          placeholder="Responder (opcional — aprova junto)"
                          value={answers[q.id] ?? ""}
                          onChange={(e) => setAnswers((current) => ({ ...current, [q.id]: e.target.value }))}
                        />
                      </>
                    ) : null}
                  </td>
                  <td>{new Date(q.createdAt).toLocaleDateString("pt-BR")}</td>
                  <td>
                    {q.status === "pendente" ? (
                      <span className="flex flex-col gap-2">
                        <button type="button" className="btn-primary px-3 py-1" disabled={busyId === q.id} onClick={() => void moderate(q.id, "aprovado", true)}>
                          Responder e aprovar
                        </button>
                        <button type="button" className="font-mono text-xs underline" disabled={busyId === q.id} onClick={() => void moderate(q.id, "aprovado", false)}>
                          Aprovar sem resposta
                        </button>
                        <button type="button" className="font-mono text-xs underline text-[#666]" disabled={busyId === q.id} onClick={() => void moderate(q.id, "rejeitado", false)}>
                          Rejeitar
                        </button>
                      </span>
                    ) : (
                      STATUS_LABEL[q.status] ?? q.status
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
