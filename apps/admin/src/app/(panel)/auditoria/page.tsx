"use client";

import { Skeleton } from "../../../components/ui/skeleton";

import { useCallback, useEffect, useState } from "react";
import { adminJson, messageOf } from "../../../lib/api";
import { useGateRedirect } from "../../../lib/useGate";

type AuditRow = {
  id: string;
  actorLabel?: string | null;
  actorUserId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  beforeJson?: string | null;
  afterJson?: string | null;
  createdAt?: string;
};

type AuditPayload = {
  items?: AuditRow[];
  total?: number;
  nextCursor?: string | null;
};

/** Ação técnica do sistema → frase que o operador entende. */
const ACTION_LABELS: Record<string, string> = {
  "product.created": "Produto criado",
  "product.updated": "Produto alterado",
  "product.published": "Produto publicado",
  "product.unpublished": "Produto despublicado",
  "product.archived": "Produto arquivado",
  "product.bulk_price_change": "Preços alterados em lote",
  "product.image.added": "Foto de produto adicionada",
  "product.image.removed": "Foto de produto removida",
  "product.images.reordered": "Fotos do produto reordenadas",
  "product.spec.added": "Especificação adicionada",
  "product.spec.removed": "Especificação removida",
  "product.related.added": "Produto relacionado adicionado",
  "product.related.removed": "Produto relacionado removido",
  "product.compatible.added": "Produto compatível adicionado",
  "product.compatible.removed": "Produto compatível removido",
  "stock.movement": "Estoque movimentado",
  "variant.stock_price.updated": "Preço/estoque da variação alterado",
  "variant.updated": "Variação alterada",
  "order.transition": "Status do pedido alterado",
  "order.created": "Pedido criado",
  "order.late_payment": "Pagamento chegou após o prazo",
  "banner.created": "Banner criado",
  "banner.updated": "Banner alterado",
  "banner.deleted": "Banner apagado",
  "banner_image.uploaded": "Imagem de banner enviada",
  "shipment.created": "Expedição registrada",
  "customer.created": "Cliente cadastrado",
  "customer.profile.update": "Dados do cliente alterados",
  "customer.password.reset": "Senha do cliente alterada",
  "customer.cpf_revealed": "CPF completo visualizado",
  "coupon.created": "Cupom criado",
  "coupon.updated": "Cupom alterado",
  "coupon.deleted": "Cupom apagado",
  "coupon.redeemed": "Cupom usado numa compra",
  "category.created": "Categoria criada",
  "category.updated": "Categoria alterada",
  "category.deleted": "Categoria excluída",
  "brand.created": "Marca criada",
  "brand.updated": "Marca alterada",
  "brand.deleted": "Marca excluída",
  "homepage_section.created": "Seção da página inicial criada",
  "homepage_section.updated": "Seção da página inicial alterada",
  "homepage_section.reordered": "Ordem das seções alterada",
  "homepage_section.deleted": "Seção da página inicial excluída",
  "settings.updated": "Configurações alteradas",
  "gateway.updated": "Gateway de pagamento alterado",
  "gateway.credentials.unavailable": "Credencial do gateway indisponível",
  "catalog.import.preview": "Prévia de importação gerada",
  "catalog.import.applied": "Importação de produtos aplicada",
  "invite.created": "Convite de operador criado",
  "invite.revoked": "Convite revogado",
  "invite.accepted": "Convite aceito (operador entrou)",
  "session.revoked": "Sessão revogada",
  "session.revoked_others": "Outras sessões revogadas",
  "fraud.reviewed": "Pedido revisado no antifraude",
  "fraud.reviewed_without_payment": "Revisão antifraude sem pagamento",
  "fraud.rule_upserted": "Regra de segurança salva",
  "fraud.watchlist_added": "Item adicionado à lista de monitoramento",
  "fraud.watchlist_removed": "Item removido da lista de monitoramento",
  "chargeback.status": "Status de problema com pagamento alterado",
  "ticket.updated": "Atendimento alterado",
  "mfa.emergency_reset": "MFA resetado pela ferramenta de emergência",
  "admin.password_reset": "Senha de operador resetada pela ferramenta",
  "permission_denied": "Acesso negado por falta de permissão",
  "checkout": "Compra finalizada",
  "checkout.gateway_unknown_result": "Resultado do gateway desconhecido (conferir)",
  "checkout.capture_unknown_result": "Captura com resultado desconhecido (conferir)",
  "checkout.capture_not_confirmed": "Captura não confirmada",
  "auth.register": "Cliente cadastrou conta",
  "auth.register.duplicate": "Cadastro duplicado (e-mail já existe)",
  "auth.login": "Cliente entrou na conta",
  "auth.login.failed": "Falha de login do cliente",
  "auth.logout": "Sessão do cliente encerrada",
  "auth.google.register": "Cliente cadastrou com Google",
  "auth.admin.login": "Operador entrou no painel",
  "auth.admin.login.failed": "Falha de login no painel",
  "auth.admin.login.locked": "Painel bloqueado após tentativas (operador)",
  "auth.admin.logout": "Operador saiu do painel",
  "auth.password.forgot": "Recuperação de senha solicitada",
};

/** Prefixos de ação por sistema, para ações novas caírem em frase legível. */
const ACTION_PREFIX_LABELS: Array<[string, string]> = [
  ["mfa.totp", "Verificação em duas etapas (app)"],
  ["mfa.passkey", "Chave de acesso (passkey)"],
  ["mfa.recovery", "Códigos de recuperação"],
  ["mfa.", "Verificação em duas etapas"],
  ["payment.", "Pagamento"],
  ["expiry.", "Expiração de pagamento"],
  ["auth.", "Acesso"],
  ["order.", "Pedido"],
  ["product.", "Produto"],
  ["customer.", "Cliente"],
  ["checkout.", "Compra"],
];

function actionLabel(action: string): string {
  const exact = ACTION_LABELS[action];
  if (exact) return exact;
  for (const [prefix, label] of ACTION_PREFIX_LABELS) {
    if (action.startsWith(prefix)) {
      const rest = action.slice(prefix.length).replace(/[._]/g, " ").trim();
      return rest ? `${label}: ${rest}` : label;
    }
  }
  return action.replace(/[._]/g, " ");
}

function shortJson(v?: string | null): string {
  if (!v) return "";
  try {
    const obj = JSON.parse(v) as Record<string, unknown>;
    const parts = Object.entries(obj)
      .filter(([, val]) => val !== undefined && val !== null && val !== "")
      .slice(0, 4)
      .map(([k, val]) => `${k}: ${typeof val === "object" ? JSON.stringify(val) : String(val)}`);
    return parts.join(" · ");
  } catch {
    return "";
  }
}

export default function AuditoriaPage() {
  const [items, setItems] = useState<AuditRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  useGateRedirect(failure);

  const load = useCallback(async (cursor?: string) => {
    setLoading(true);
    setError("");
    try {
      const path = cursor ? `/api/admin/audit?limit=100&cursor=${encodeURIComponent(cursor)}` : "/api/admin/audit?limit=100";
      const payload = await adminJson<AuditPayload>(path);
      const rows = payload.items ?? [];
      setItems((prev) => (cursor ? [...prev, ...rows] : rows));
      setNextCursor(payload.nextCursor ?? null);
      setFailure(null);
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao carregar o histórico."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <main className="px-6 pb-24">
      <div className="admin-section-head">
        <div>
          <span className="admin-section-head__kicker">Configurações</span>
          <h1 className="admin-section-head__title">O que mudou e por quê</h1>
          <p className="admin-section-head__subtitle">
            Registro de quem alterou o quê no painel — produto, estoque, pedido, banner e configurações.
          </p>
        </div>
      </div>

      {error ? (
        <p className="admin-notice admin-notice--err" role="alert">{error}</p>
      ) : null}

      {loading && items.length === 0 ? (
        <div role="status" aria-busy="true" aria-label="Carregando histórico"><Skeleton className="h-24 w-full" /></div>
      ) : items.length === 0 && !error ? (
        <div className="admin-empty">
          <h2 className="admin-empty__title">Nenhuma alteração registrada</h2>
          <p className="admin-empty__text">Quando alguém mexer no painel, a alteração aparece aqui com nome e horário.</p>
        </div>
      ) : (
        <>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Quando</th>
                  <th>Quem</th>
                  <th>O que mudou</th>
                  <th>Detalhe</th>
                </tr>
              </thead>
              <tbody>
                {items.map((r) => {
                  const detail = shortJson(r.afterJson) || shortJson(r.beforeJson);
                  const who = r.actorLabel || (r.actorUserId ? "Operador" : "Sistema");
                  const where = detail || (r.entityId ? `${r.entity} #${r.entityId.slice(0, 8)}` : r.entity);
                  return (
                    <tr key={r.id}>
                      <td className="font-mono text-[0.75rem] text-muted-foreground">
                        {r.createdAt ? new Date(r.createdAt).toLocaleString("pt-BR") : "—"}
                      </td>
                      <td className="font-mono text-sm text-white">{who}</td>
                      <td className="font-mono text-sm font-bold text-white">{actionLabel(r.action)}</td>
                      <td className="font-mono text-[0.75rem] text-muted-foreground">{where}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {nextCursor ? (
            <button type="button" className="btn-secondary px-6 py-3 mt-6" disabled={loading} onClick={() => void load(nextCursor)}>
              {loading ? "Carregando…" : "Carregar mais antigas"}
            </button>
          ) : null}
        </>
      )}
    </main>
  );
}
