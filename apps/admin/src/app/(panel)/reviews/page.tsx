// language: TSX, file: apps/admin/src/app/(panel)/reviews/page.tsx, target: Next.js App Router
// Moderação de avaliações (PDP-04): nasce pendente, só aprovado é público.
"use client";

import { useCallback, useEffect, useState } from "react";
import { adminJson, messageOf } from "../../../lib/api";
import { useGateRedirect } from "../../../lib/useGate";

type Review = {
  id: string;
  rating: number;
  title: string | null;
  body: string;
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

export default function ReviewsPage() {
  const [items, setItems] = useState<Review[]>([]);
  const [status, setStatus] = useState("pendente");
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  useGateRedirect(failure);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const json = (await adminJson(`/api/admin/reviews?status=${status}`)) as { reviews?: Review[] };
      setItems(json.reviews ?? []);
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao carregar avaliações."));
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function moderate(id: string, next: "aprovado" | "rejeitado") {
    setBusyId(id);
    setError("");
    setNotice("");
    try {
      await adminJson(`/api/admin/reviews/${id}/moderate`, {
        method: "PATCH",
        body: JSON.stringify({ status: next }),
      });
      setNotice(next === "aprovado" ? "Avaliação aprovada e publicada." : "Avaliação rejeitada.");
      await load();
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao moderar avaliação."));
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <main className="px-6 pb-24">
        <p className="font-mono text-xs text-[#666]" role="status">Carregando avaliações…</p>
      </main>
    );
  }

  return (
    <main className="px-6 pb-24">
      <div className="admin-section-head">
        <div>
          <span className="admin-section-head__kicker">Produtos</span>
          <h1 className="admin-section-head__title">Avaliações</h1>
          <p className="admin-section-head__subtitle">Só aparece na loja o que está aprovado. Avaliações nascem pendentes, de quem comprou e recebeu o item.</p>
        </div>
      </div>

      {error ? (
        <p className="admin-notice admin-notice--err" role="alert">{error}</p>
      ) : null}
      {notice ? (
        <p className="admin-notice admin-notice--ok" role="status">{notice}</p>
      ) : null}

      <div className="field mb-6" style={{ maxWidth: 240 }}>
        <label htmlFor="rv-status">Status</label>
        <select id="rv-status" className="select w-full" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="pendente">Pendentes</option>
          <option value="aprovado">Aprovadas</option>
          <option value="rejeitado">Rejeitadas</option>
        </select>
      </div>

      {items.length === 0 ? (
        <div className="admin-empty">
          <p className="text-[#666] font-mono text-xs">Nenhuma avaliação {STATUS_LABEL[status]?.toLowerCase() ?? ""}.</p>
        </div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Nota</th>
                <th>Produto</th>
                <th>Cliente</th>
                <th>Avaliação</th>
                <th>Data</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id}>
                  <td>{"★".repeat(r.rating)}{"☆".repeat(5 - r.rating)}</td>
                  <td>{r.productName}</td>
                  <td>{r.customerName}<br />{r.customerEmail}</td>
                  <td>
                    {r.title ? <strong>{r.title}</strong> : null}
                    <br />
                    {r.body}
                  </td>
                  <td>{new Date(r.createdAt).toLocaleDateString("pt-BR")}</td>
                  <td>
                    {r.status === "pendente" ? (
                      <span className="flex gap-2">
                        <button type="button" className="btn-primary px-3 py-1" disabled={busyId === r.id} onClick={() => void moderate(r.id, "aprovado")}>
                          Aprovar
                        </button>
                        <button type="button" className="font-mono text-xs underline text-[#666]" disabled={busyId === r.id} onClick={() => void moderate(r.id, "rejeitado")}>
                          Rejeitar
                        </button>
                      </span>
                    ) : (
                      STATUS_LABEL[r.status] ?? r.status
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
