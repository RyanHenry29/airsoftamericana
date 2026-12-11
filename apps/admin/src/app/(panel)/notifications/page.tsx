"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Bell, CheckCircle2, Menu, X } from "lucide-react";
import { adminJson, messageOf } from "../../../lib/api";

type Notification = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  severity: "info" | "warning" | "critical";
  readAt: string | null;
  createdAt: string;
};

type NotificationFilter = "all" | "unread";

function formatDate(iso: string): string {
  const date = new Date(iso);
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatBody(body: string | null, maxLength = 80): string {
  if (!body) return "";
  return body.length > maxLength ? body.slice(0, maxLength) + "..." : body;
}

function NotificationsInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const filterParam = searchParams.get("filter");
  const [filter, setFilter] = useState<NotificationFilter>(
    filterParam === "unread" ? "unread" : "all",
  );
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);
  const [error, setError] = useState<string>("");
  const [deleting, setDeleting] = useState<string | null>(null);

  const items = useMemo(() => {
    return filter === "unread"
      ? notifications.filter((n) => !n.readAt)
      : notifications;
  }, [notifications, filter]);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await adminJson<{ items: Notification[] }>(
        `/api/admin/notifications?limit=100&unreadOnly=${filter === "unread"}`,
      );
      setNotifications(data.items ?? []);
    } catch (e) {
      setError(messageOf(e, "Falha ao carregar notificações."));
    } finally {
      setLoading(false);
    }
  }, [filter]);

  const loadUnreadCount = useCallback(async () => {
    try {
      const data = await adminJson<{ count: number }>(
        "/api/admin/notifications/unread-count",
      );
      setUnreadCount(data.count ?? 0);
    } catch {
      // ignore
    }
  }, []);

  const markRead = useCallback(async (id: string) => {
    try {
      await adminJson(`/api/admin/notifications/${id}/read`, {
        method: "POST",
      });
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n)),
      );
      if (unreadCount > 0) setUnreadCount((prev) => prev - 1);
    } catch {
      // ignore
    }
  }, [unreadCount]);

  const markAllRead = useCallback(async () => {
    try {
      await adminJson("/api/admin/notifications/mark-all-read", {
        method: "POST",
      });
      setNotifications((prev) =>
        prev.map((n) => (!n.readAt ? { ...n, readAt: new Date().toISOString() } : n)),
      );
      setUnreadCount(0);
    } catch {
      // ignore
    }
  }, []);

  const deleteNotification = useCallback(async (id: string) => {
    setDeleting(id);
    try {
      await adminJson(`/api/admin/notifications/${id}`, {
        method: "DELETE",
      });
      setNotifications((prev) => prev.filter((n) => n.id !== id));
    } catch {
      // ignore
    } finally {
      setDeleting(null);
    }
  }, []);

  useEffect(() => {
    void loadNotifications();
    void loadUnreadCount();
  }, [loadNotifications, loadUnreadCount]);

  const handleFilterChange = (newFilter: NotificationFilter) => {
    setFilter(newFilter);
    router.push(
      newFilter === "unread" ? "/notifications?filter=unread" : "/notifications",
      { scroll: false },
    );
  };

  return (
    <main className="px-6 pb-24">
      <div className="admin-section-head">
        <div>
          <span className="admin-section-head__kicker">Ação</span>
          <h1 className="admin-section-head__title">Notificações</h1>
          <p className="admin-section-head__subtitle">
            Notificações do sistema: pedidos, estoque, avaliações.
          </p>
        </div>
      </div>

      {error ? (
        <p className="admin-notice admin-notice--err" role="alert">{error}</p>
      ) : null}

      <div className="flex items-center justify-between mb-4">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => handleFilterChange("all")}
            className={`font-mono text-xs uppercase font-bold px-3 py-2 border transition-colors ${
              filter === "all"
                ? "bg-[#8bcf16] text-black border-[#8bcf16]"
                : "border-[#222] text-muted-foreground hover:border-[#8bcf16] hover:text-[#8bcf16]"
            }`}
          >
            Todas ({notifications.length})
          </button>
          <button
            type="button"
            onClick={() => handleFilterChange("unread")}
            className={`font-mono text-xs uppercase font-bold px-3 py-2 border transition-colors ${
              filter === "unread"
                ? "bg-[#8bcf16] text-black border-[#8bcf16]"
                : "border-[#222] text-muted-foreground hover:border-[#8bcf16] hover:text-[#8bcf16]"
            }`}
          >
            Não lidas ({unreadCount})
          </button>
        </div>
        {filter === "unread" && unreadCount > 0 && (
          <button
            type="button"
            onClick={markAllRead}
            className="btn-secondary px-4 py-2 text-sm"
          >
            Marcar todas como lidas
          </button>
        )}
      </div>

      {loading ? (
        <p className="font-mono text-xs text-muted-foreground" role="status">
          Carregando notificações…
        </p>
      ) : items.length === 0 ? (
        <div className="admin-empty">
          <p className="text-muted-foreground font-mono text-xs">
            Nenhuma notificação encontrada.
          </p>
        </div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Status</th>
                <th>Título</th>
                <th>Mensagem</th>
                <th>Data</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {items.map((n) => (
                <tr key={n.id} className={n.readAt ? "opacity-60" : ""}>
                  <td className="p-3 font-mono text-xs">
                    {n.readAt ? (
                      <CheckCircle2 size={16} className="text-[#8bcf16]" />
                    ) : null}
                  </td>
                  <td className="p-3 font-mono text-sm text-white">
                    {n.title}
                  </td>
                  <td className="p-3 font-mono text-xs text-muted-foreground max-w-xs">
                    {formatBody(n.body)}
                  </td>
                  <td className="p-3 font-mono text-xs text-muted-foreground whitespace-nowrap">
                    {formatDate(n.createdAt)}
                  </td>
                  <td className="p-3">
                    {n.readAt ? (
                      <button
                        type="button"
                        onClick={() => deleteNotification(n.id)}
                        disabled={deleting === n.id}
                        className="font-mono text-[0.75rem] uppercase text-muted-foreground hover:text-destructive transition-colors"
                        aria-label="Excluir notificação"
                      >
                        {deleting === n.id ? "Excluindo…" : "Excluir"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => markRead(n.id)}
                        className="font-mono text-[0.75rem] uppercase text-[#8bcf16] hover:text-[#6aa912] transition-colors"
                        aria-label="Marcar como lida"
                      >
                        Marcar como lida
                      </button>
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

export default function NotificationsPage() {
  return (
    <Suspense
      fallback={
        <main className="admin-main">
          <p>Carregando notificações…</p>
        </main>
      }
    >
      <NotificationsInner />
    </Suspense>
  );
}