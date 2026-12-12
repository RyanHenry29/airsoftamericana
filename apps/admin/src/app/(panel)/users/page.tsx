"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
import { ApiError, adminJson, clearCsrfToken, messageOf } from "../../../lib/api";
import { useGateRedirect } from "../../../lib/useGate";

const ROLES = [
  "superadmin",
  "gerente",
  "estoque",
  "atendimento",
  "marketing",
  "financeiro",
  "somente-leitura",
] as const;

type Operator = {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
  mfaEnabled: boolean;
  needsRoleReview: boolean;
  lastLoginAt: string | null;
  createdAt: string;
};

type UsersPayload = {
  items: Operator[];
  actor: { id: string | null; role: string | null };
};

type SessionRow = {
  id: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
};

type InviteRow = {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
  status: "active" | "expired" | "used";
};

type InvitePayload = {
  invite: { id: string; email: string; role: string; expiresAt: string; token: string };
};

type PasskeyRow = {
  id: string;
  label: string | null;
  createdAt: string;
  lastUsedAt: string | null;
};

function fmt(v: string | null | undefined) {
  if (!v) return "—";
  try {
    return new Date(v).toLocaleString("pt-BR");
  } catch {
    return v;
  }
}

function maskIp(ip: string | null | undefined) {
  if (!ip) return "—";
  const v4 = ip.match(/^(\d{1,3}\.\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (v4) return `${v4[1]}.•.•`;
  if (ip.includes(":")) {
    const parts = ip.split(":").filter(Boolean);
    if (parts.length >= 2) return `${parts.slice(0, 2).join(":")}:••••:••••`;
  }
  return "•••";
}

type PasswordForm = {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
};

type PasswordFieldErrors = Partial<Record<keyof PasswordForm, string>>;

/** Espelha a passwordSchema da API (8–128, letra + número) e as regras do handler. */
function validatePasswordForm(form: PasswordForm): PasswordFieldErrors {
  const errors: PasswordFieldErrors = {};
  if (!form.currentPassword) errors.currentPassword = "Informe a senha atual.";
  if (
    form.newPassword.length < 8 ||
    form.newPassword.length > 128 ||
    !/[A-Za-z]/.test(form.newPassword) ||
    !/\d/.test(form.newPassword)
  ) {
    errors.newPassword = "Use pelo menos 8 caracteres, com 1 letra e 1 número.";
  } else if (form.newPassword === form.currentPassword) {
    errors.newPassword = "A nova senha deve ser diferente da atual.";
  }
  if (!form.confirmPassword) errors.confirmPassword = "Confirme a nova senha.";
  else if (form.confirmPassword !== form.newPassword) {
    errors.confirmPassword = "A confirmação não confere com a nova senha.";
  }
  return errors;
}

function PasswordField({
  id,
  label,
  toggleLabel,
  autoComplete,
  value,
  error,
  hint,
  onChange,
}: {
  id: string;
  label: string;
  toggleLabel: string;
  autoComplete: "current-password" | "new-password";
  value: string;
  error?: string;
  hint?: string;
  onChange: (value: string) => void;
}) {
  const [reveal, setReveal] = useState(false);
  const describedBy =
    [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  const toggleText = reveal ? `Ocultar ${toggleLabel}` : `Mostrar ${toggleLabel}`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="relative">
        <input
          id={id}
          name={id}
          type={reveal ? "text" : "password"}
          className="input w-full pr-12"
          autoComplete={autoComplete}
          spellCheck={false}
          required
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          onClick={() => setReveal((v) => !v)}
          aria-pressed={reveal}
          aria-label={toggleText}
          title={toggleText}
          className="absolute inset-y-0 right-0 flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center text-muted-foreground transition-colors hover:text-[#8bcf16] focus-visible:text-[#8bcf16]"
        >
          {reveal ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
        </button>
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="hint">{hint}</p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1.5 text-xs font-semibold text-destructive">{error}</p>
      ) : null}
    </div>
  );
}

export default function UsersPage() {
  const [data, setData] = useState<UsersPayload | null>(null);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [passkeys, setPasskeys] = useState<PasskeyRow[]>([]);
  const [regenCodes, setRegenCodes] = useState<string[] | null>(null);
  const [copiedCodes, setCopiedCodes] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [invite, setInvite] = useState<InvitePayload["invite"] | null>(null);
  const [inviteForm, setInviteForm] = useState({ email: "", role: "atendimento" });
  const [pwForm, setPwForm] = useState<PasswordForm>({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [pwFieldErrors, setPwFieldErrors] = useState<PasswordFieldErrors>({});
  const [pwBusy, setPwBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  useGateRedirect(failure);

  const loadInvites = useCallback(async () => {
    try {
      const p = await adminJson<{ items: InviteRow[] }>("/api/admin/invites");
      setInvites(p.items ?? []);
    } catch {
      setInvites([]);
    }
  }, []);

  const loadSessions = useCallback(async () => {
    try {
      const payload = await adminJson<{ items: SessionRow[] }>("/api/admin/sessions");
      setSessions(payload.items ?? []);
    } catch {
      setSessions([]);
    }
  }, []);

  const loadPasskeys = useCallback(async () => {
    try {
      const p = await adminJson<{ items: PasskeyRow[] }>("/api/admin/mfa/webauthn/credentials");
      setPasskeys(p.items ?? []);
    } catch {
      setPasskeys([]);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const payload = await adminJson<UsersPayload>("/api/admin/users");
      setData(payload);
      setFailure(null);
      setError("");
      await Promise.all([loadSessions(), loadPasskeys()]);
      if (payload.actor?.role === "superadmin") await loadInvites();
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao carregar operadores."));
    } finally {
      setLoading(false);
    }
  }, [loadInvites, loadPasskeys, loadSessions]);

  useEffect(() => {
    load();
  }, [load]);

  async function changeRole(id: string, role: string, name: string) {
    if (!window.confirm(`Confirmar alteração de papel de "${name}" para "${role}"?`)) {
      await load();
      return;
    }
    setError("");
    setNotice("");
    try {
      await adminJson(`/api/admin/users/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ role, confirm: true }),
      });
      await load();
      setNotice("Papel atualizado.");
    } catch (e) {
      await load();
      setError(messageOf(e, "Falha ao alterar o papel."));
    }
  }

  async function createInvite(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    setInvite(null);
    try {
      const payload = await adminJson<InvitePayload>("/api/admin/invites", {
        method: "POST",
        body: JSON.stringify({
          email: inviteForm.email.trim().toLowerCase(),
          role: inviteForm.role,
        }),
      });
      setInvite(payload.invite);
      setInviteForm({ email: "", role: "atendimento" });
      await loadInvites();
    } catch (e) {
      setError(messageOf(e, "Falha ao criar o convite."));
    } finally {
      setBusy(false);
    }
  }

  async function revokeInvite(id: string, email: string) {
    if (!window.confirm(`Revogar o convite de ${email}?`)) return;
    setError("");
    setNotice("");
    try {
      await adminJson(`/api/admin/invites/${id}`, { method: "DELETE" });
      setNotice("Convite revogado.");
      await loadInvites();
    } catch (e) {
      setError(messageOf(e, "Falha ao revogar o convite."));
    }
  }

  async function revokeSession(id: string, label: string) {
    if (!window.confirm(`Revogar esta sessão (${label})? Você precisará entrar novamente nesse dispositivo.`)) return;
    setError("");
    setNotice("");
    try {
      await adminJson(`/api/admin/sessions/${id}`, { method: "DELETE" });
      setNotice("Sessão revogada.");
      await loadSessions();
    } catch (e) {
      setError(messageOf(e, "Falha ao revogar a sessão."));
    }
  }

  async function revokeOthers() {
    if (!window.confirm("Revogar todas as outras sessões? Você permanecerá conectado apenas nesta sessão.")) return;
    setError("");
    setNotice("");
    try {
      const res = await adminJson<{ revoked: number }>("/api/admin/sessions/revoke-others", {
        method: "POST",
        body: JSON.stringify({ confirm: true }),
      });
      setNotice(`Outras sessões revogadas: ${res.revoked}.`);
      await loadSessions();
    } catch (e) {
      setError(messageOf(e, "Falha ao revogar as outras sessões."));
    }
  }

  async function renamePasskey(id: string, current: string | null) {
    const label = window.prompt("Novo nome da passkey:", current || "Passkey");
    if (label === null) return;
    setError("");
    setNotice("");
    try {
      await adminJson(`/api/admin/mfa/webauthn/credentials/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ label: label.trim() || "Passkey" }),
      });
      setNotice("Passkey renomeada.");
      await loadPasskeys();
    } catch (e: any) {
      if (e?.code === "reauth_required") {
        const code = window.prompt("Reautenticação necessária. Informe o código TOTP atual:");
        if (!code) return;
        try {
          await adminJson(`/api/admin/mfa/webauthn/credentials/${id}`, {
            method: "PATCH",
            body: JSON.stringify({ label: label.trim() || "Passkey", totpCode: code.trim() }),
          });
          setNotice("Passkey renomeada.");
          await loadPasskeys();
        } catch (e2) {
          setError(messageOf(e2, "Falha ao renomear a passkey."));
        }
        return;
      }
      setError(messageOf(e, "Falha ao renomear a passkey."));
    }
  }

  async function removePasskey(id: string, label: string | null) {
    if (!window.confirm(`Remover a passkey "${label || "Passkey"}"?`)) return;
    setError("");
    setNotice("");
    try {
      await adminJson(`/api/admin/mfa/webauthn/credentials/${id}`, { method: "DELETE", body: JSON.stringify({}) });
      setNotice("Passkey removida.");
      await loadPasskeys();
    } catch (e: any) {
      if (e?.code === "reauth_required") {
        const code = window.prompt("Reautenticação necessária. Informe o código TOTP atual:");
        if (!code) return;
        try {
          await adminJson(`/api/admin/mfa/webauthn/credentials/${id}`, {
            method: "DELETE",
            body: JSON.stringify({ totpCode: code.trim() }),
          });
          setNotice("Passkey removida.");
          await loadPasskeys();
        } catch (e2) {
          setError(messageOf(e2, "Falha ao remover a passkey."));
        }
        return;
      }
      setError(messageOf(e, "Falha ao remover a passkey."));
    }
  }

  async function registerPasskey() {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const { startRegistration } = await import("@simplewebauthn/browser");
      const options = await adminJson<Record<string, unknown>>("/api/admin/mfa/webauthn/register/options", { method: "POST" });
      const response = await startRegistration({ optionsJSON: options as never });
      const res = await adminJson<{ ok: boolean; recoveryCodes?: string[] }>("/api/admin/mfa/webauthn/register/verify", {
        method: "POST",
        body: JSON.stringify(response),
      });
      if (res.recoveryCodes?.length) setRegenCodes(res.recoveryCodes);
      setNotice("Passkey cadastrada.");
      await loadPasskeys();
    } catch (e: any) {
      if (e?.name === "NotAllowedError") setError("Cadastro de passkey cancelado.");
      else setError(messageOf(e, "Não foi possível cadastrar a passkey neste dispositivo/navegador."));
    } finally {
      setBusy(false);
    }
  }

  async function regenerateRecovery() {
    if (!window.confirm("Regenerar códigos de recuperação? Os códigos atuais deixarão de funcionar.")) return;
    setError("");
    setNotice("");
    try {
      const res = await adminJson<{ recoveryCodes?: string[] }>("/api/admin/mfa/recovery/regenerate", {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (res.recoveryCodes?.length) setRegenCodes(res.recoveryCodes);
      setNotice("Códigos de recuperação regenerados.");
    } catch (e: any) {
      if (e?.code === "reauth_required") {
        const code = window.prompt("Reautenticação necessária. Informe o código TOTP atual:");
        if (!code) return;
        try {
          const res = await adminJson<{ recoveryCodes?: string[] }>("/api/admin/mfa/recovery/regenerate", {
            method: "POST",
            body: JSON.stringify({ totpCode: code.trim() }),
          });
          if (res.recoveryCodes?.length) setRegenCodes(res.recoveryCodes);
          setNotice("Códigos de recuperação regenerados.");
        } catch (e2) {
          setError(messageOf(e2, "Falha ao regenerar códigos."));
        }
        return;
      }
      setError(messageOf(e, "Falha ao regenerar códigos de recuperação."));
    }
  }

  async function copyRegenCodes() {
    if (!regenCodes) return;
    try {
      await navigator.clipboard.writeText(regenCodes.join("\n"));
      setCopiedCodes(true);
      setTimeout(() => setCopiedCodes(false), 2000);
    } catch {
      setError("Não foi possível copiar os códigos. Copie manualmente.");
    }
  }

  function updatePwField(key: keyof PasswordForm, value: string) {
    setPwForm((prev) => ({ ...prev, [key]: value }));
    setPwFieldErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
  }

  async function changeMyPassword(e: React.FormEvent) {
    e.preventDefault();
    if (pwBusy) return;
    setError("");
    setNotice("");
    const fieldErrors = validatePasswordForm(pwForm);
    setPwFieldErrors(fieldErrors);
    const firstInvalid = (Object.keys(fieldErrors) as (keyof PasswordForm)[])[0];
    if (firstInvalid) {
      document.getElementById(`my-${firstInvalid}`)?.focus();
      return;
    }
    if (
      !window.confirm(
        "Alterar sua senha? Todas as sessões serão encerradas e você precisará confirmar o segundo fator (MFA) novamente.",
      )
    ) {
      return;
    }
    setPwBusy(true);
    try {
      await adminJson("/api/admin/me/password", {
        method: "POST",
        body: JSON.stringify(pwForm),
      });
      setPwForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setPwFieldErrors({});
      setNotice("Senha alterada. Confirme o segundo fator para continuar.");
      // A troca rotaciona a sessão (a nova nasce sem MFA verificado): o token
      // CSRF em cache é o da sessão anterior — mesmo padrão do login.
      clearCsrfToken();
      router.replace("/mfa/verify");
    } catch (err) {
      // Inline por campo; o 401 aqui é "senha atual incorreta", não sessão
      // expirada — por isso não passa pelo messageOf (que traduz 401 assim).
      if (err instanceof ApiError && err.status === 401 && err.message === "Senha atual incorreta") {
        setPwFieldErrors({ currentPassword: "Senha atual incorreta." });
        document.getElementById("my-currentPassword")?.focus();
      } else if (err instanceof ApiError && err.status === 400 && err.message.includes("diferente da atual")) {
        setPwFieldErrors({ newPassword: "A nova senha deve ser diferente da atual." });
        document.getElementById("my-newPassword")?.focus();
      } else if (err instanceof ApiError && err.status === 400 && err.message.includes("confirmação")) {
        setPwFieldErrors({ confirmPassword: "A confirmação não confere com a nova senha." });
        document.getElementById("my-confirmPassword")?.focus();
      } else {
        setError(messageOf(err, "Falha ao alterar a senha."));
      }
    } finally {
      setPwBusy(false);
    }
  }

  const isSuper = data?.actor?.role === "superadmin";
  const actorId = data?.actor?.id;

  if (loading) {
    return (
      <main className="px-6 pb-24" aria-busy="true">
        <p className="sr-only" role="status" aria-live="polite">Carregando usuários e permissões…</p>
        <div className="grid grid-cols-1 gap-4" aria-hidden="true">
          <div className="h-20 bg-[#0a0a0a] border border-[#111]" />
          <div className="h-20 bg-[#0a0a0a] border border-[#111]" />
        </div>
      </main>
    );
  }

  return (
    <main className="px-6 pb-24">
      <div className="admin-section-head">
        <div>
          <span className="admin-section-head__kicker">Acessos</span>
          <h1 className="admin-section-head__title">Usuários e permissões</h1>
          <p className="admin-section-head__subtitle">Papéis, MFA, passkeys, convites e sessões</p>
        </div>
      </div>

      <div aria-live="polite" aria-atomic="true">
        {error ? (
          <p className="admin-notice admin-notice--err" role="alert">{error}</p>
        ) : null}
        {notice ? (
          <p className="admin-notice admin-notice--ok" role="status">{notice}</p>
        ) : null}
      </div>

      {regenCodes ? (
        <section className="admin-empty mb-12" style={{ borderColor: "var(--primary)" }}>
          <div className="admin-empty__num" style={{ color: "var(--primary)" }}>{regenCodes.length}</div>
          <h2 className="admin-empty__title">Códigos de recuperação</h2>
          <p className="admin-empty__text" style={{ color: "#dc2626", fontWeight: "700", textTransform: "uppercase", letterSpacing: "0.1em" }}>
            Aviso: exibidos uma única vez. Não poderão ser mostrados novamente.
          </p>
          <ul className="grid grid-cols-2 gap-3 font-mono text-sm text-white">
            {regenCodes.map((c) => <li key={c} className="border border-[#111] px-3 py-2 tracking-wider">{c}</li>)}
          </ul>
          <div className="flex gap-4 mt-6 flex-wrap">
            <button type="button" onClick={copyRegenCodes} className="btn-secondary px-6 py-3 border border-[#8bcf16] text-[#8bcf16]">{copiedCodes ? "Copiado" : "Copiar códigos"}</button>
            <button type="button" onClick={() => { if (window.confirm("Fechar os códigos de recuperação? Eles não serão exibidos novamente.")) setRegenCodes(null); }} className="btn-secondary px-6 py-3 border border-[#111] text-muted-foreground">Já salvei, fechar</button>
          </div>
        </section>
      ) : null}

      <section className="mb-12">
        <div className="admin-section-head">
          <div>
            <span className="admin-section-head__kicker">Minha conta</span>
            <h2 className="admin-section-head__title">Alterar minha senha</h2>
            <p className="admin-section-head__subtitle">Todas as sessões serão encerradas e será preciso confirmar o segundo fator de novo</p>
          </div>
        </div>
        <form onSubmit={changeMyPassword} className="admin-form grid grid-cols-1 gap-4 max-w-2xl" aria-label="Alterar minha senha">
          <PasswordField
            id="my-currentPassword"
            label="Senha atual"
            toggleLabel="a senha atual"
            autoComplete="current-password"
            value={pwForm.currentPassword}
            error={pwFieldErrors.currentPassword}
            onChange={(v) => updatePwField("currentPassword", v)}
          />
          <PasswordField
            id="my-newPassword"
            label="Nova senha"
            toggleLabel="a nova senha"
            autoComplete="new-password"
            hint="Mínimo de 8 caracteres, com pelo menos 1 letra e 1 número."
            value={pwForm.newPassword}
            error={pwFieldErrors.newPassword}
            onChange={(v) => updatePwField("newPassword", v)}
          />
          <PasswordField
            id="my-confirmPassword"
            label="Confirmar nova senha"
            toggleLabel="a confirmação da nova senha"
            autoComplete="new-password"
            value={pwForm.confirmPassword}
            error={pwFieldErrors.confirmPassword}
            onChange={(v) => updatePwField("confirmPassword", v)}
          />
          <div>
            <button type="submit" className="btn-primary py-3" disabled={pwBusy}>
              {pwBusy ? "Alterando…" : "Alterar senha"}
            </button>
          </div>
        </form>
      </section>

      <section className="mb-12">
        <div className="admin-section-head">
          <div>
            <span className="admin-section-head__kicker">Time do painel</span>
            <h2 className="admin-section-head__title">Operadores</h2>
            <p className="admin-section-head__subtitle">{(data?.items.length ?? 0)} operador(es)</p>
          </div>
        </div>
        {(data?.items.length ?? 0) === 0 ? (
          <div className="admin-empty">
            <div className="admin-empty__num">0</div>
            <h2 className="admin-empty__title">Nenhum operador</h2>
            <p className="admin-empty__text">Convide o primeiro operador para o painel.</p>
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>E-mail</th>
                  <th>Papel</th>
                  <th>Status</th>
                  <th>MFA</th>
                  <th>Último acesso</th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <div className="font-mono text-sm font-bold text-white">
                        {u.name}
                        {u.id === actorId ? <span className="text-muted-foreground font-normal"> (você)</span> : null}
                      </div>
                      {u.needsRoleReview ? (
                        <span className="font-mono text-[0.75rem] uppercase tracking-widest text-destructive block mt-1">
                          Revisar papel
                        </span>
                      ) : null}
                    </td>
                    <td className="font-mono text-sm text-white">{u.email}</td>
                    <td>
                      {isSuper && u.id !== actorId ? (
                        <select
                          className="select"
                          value={u.role}
                          aria-label={`Papel de ${u.name}`}
                          onChange={(e) => changeRole(u.id, e.target.value, u.name)}
                        >
                          {ROLES.map((r) => (
                            <option key={r} value={r}>{r}</option>
                          ))}
                        </select>
                      ) : (
                        <span
                          className="font-mono text-sm text-muted-foreground"
                          title={u.id === actorId ? "Você não pode alterar o próprio papel" : undefined}
                        >
                          {u.role}
                          {u.id === actorId ? <span className="text-[0.75rem] uppercase tracking-widest"> · não alterável</span> : null}
                        </span>
                      )}
                    </td>
                    <td>
                      <span className={`admin-badge ${u.active ? "admin-badge--ok" : "admin-badge--err"}`}>
                        {u.active ? "Ativo" : "Inativo"}
                      </span>
                    </td>
                    <td>
                      <span className={`admin-badge ${u.mfaEnabled ? "admin-badge--ok" : "admin-badge--err"}`}>
                        {u.mfaEnabled ? "Ativo" : "Pendente"}
                      </span>
                    </td>
                    <td className="font-mono text-sm text-muted-foreground">{fmt(u.lastLoginAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {isSuper ? (
        <section className="mb-12">
          <div className="admin-section-head">
            <div>
              <span className="admin-section-head__kicker">Convites</span>
              <h2 className="admin-section-head__title">Convites ativos</h2>
            </div>
          </div>

          <form onSubmit={createInvite} className="admin-form grid grid-cols-1 md:grid-cols-3 gap-4 items-end max-w-3xl">
            <div className="field">
              <label htmlFor="invite-email">E-mail do convidado</label>
              <input id="invite-email" name="invite-email" type="email" autoComplete="email" spellCheck={false} required className="input w-full" value={inviteForm.email} onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="invite-role">Papel inicial</label>
              <select id="invite-role" name="invite-role" className="select w-full" value={inviteForm.role} onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })}>
                {ROLES.filter((r) => r !== "superadmin").map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
            <button type="submit" className="btn-primary py-3" disabled={busy}>{busy ? "Criando..." : "Gerar convite"}</button>
          </form>

          {invite ? (
            <div className="admin-empty mt-6" style={{ borderColor: "var(--primary)" }}>
              <div className="admin-empty__num" style={{ color: "var(--primary)" }}>!</div>
              <h2 className="admin-empty__title">Convite de {invite.email}</h2>
              <p className="admin-empty__text">
                Token de uso único, válido até {fmt(invite.expiresAt)}. Não será exibido novamente após sair desta tela.
              </p>
              <div className="mt-4">
                <p className="font-mono text-[0.75rem] uppercase tracking-widest text-muted-foreground mb-2">Link de convite (sensível)</p>
                <code className="block font-mono text-xs text-white border border-[#111] bg-[#000] px-3 py-2 break-all">
                  {`${typeof window !== "undefined" ? window.location.origin : ""}/convite?token=${invite.token}`}
                </code>
                <button
                  type="button"
                  onClick={async () => {
                    setError("");
                    setNotice("");
                    try {
                      await navigator.clipboard.writeText(`${window.location.origin}/convite?token=${invite.token}`);
                      setNotice("Link do convite copiado.");
                    } catch {
                      setError("Não foi possível copiar o link. Copie manualmente.");
                    }
                  }}
                  className="btn-secondary mt-3 px-6 py-3 border border-[#8bcf16] text-[#8bcf16]"
                >
                  Copiar link
                </button>
              </div>
            </div>
          ) : null}

          {invites.length > 0 ? (
            <div className="admin-table-wrap mt-6">
              <table className="admin-table">
                <thead>
                  <tr><th>E-mail</th><th>Papel</th><th>Expira</th><th>Status</th><th>Ação</th></tr>
                </thead>
                <tbody>
                  {invites.map((i) => (
                    <tr key={i.id}>
                      <td className="font-mono text-sm text-white">{i.email}</td>
                      <td className="font-mono text-sm text-muted-foreground">{i.role}</td>
                      <td className="font-mono text-sm text-muted-foreground">{fmt(i.expiresAt)}</td>
                      <td className="font-mono text-[0.75rem] uppercase text-muted-foreground">{i.status === "active" ? "Ativo" : i.status === "expired" ? "Expirado" : "Usado"}</td>
                      <td>
                        {i.status === "active" ? (
                          <button
                            type="button"
                            onClick={() => revokeInvite(i.id, i.email)}
                            aria-label={`Revogar convite de ${i.email}`}
                            className="font-mono text-[0.75rem] uppercase font-bold py-1 px-3 border border-[#111] text-muted-foreground hover:border-[#dc2626] hover:text-destructive"
                          >
                            Revogar
                          </button>
                        ) : <span className="font-mono text-[0.75rem] text-muted-foreground">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="mb-12">
        <div className="admin-section-head">
          <div>
            <span className="admin-section-head__kicker">Sessão</span>
            <h2 className="admin-section-head__title">Minhas sessões</h2>
          </div>
          {sessions.length > 1 ? (
            <button type="button" onClick={revokeOthers} className="font-mono text-[0.75rem] uppercase font-bold py-1 px-3 border border-[#111] text-muted-foreground hover:border-[#dc2626] hover:text-destructive">
              Revogar outras sessões
            </button>
          ) : null}
        </div>
        {sessions.length === 0 ? (
          <p className="font-mono text-xs text-muted-foreground">Nenhuma sessão ativa registrada.</p>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr><th>Dispositivo</th><th>IP (parcial)</th><th>Início</th><th>Último uso</th><th>Expira</th><th>Ação</th></tr>
              </thead>
              <tbody>
                {sessions.map((s) => {
                  const deviceLabel = s.userAgent ?? "dispositivo desconhecido";
                  return (
                  <tr key={s.id}>
                    <td className="font-mono text-sm text-white">
                      <span className="block max-w-[260px] truncate">{deviceLabel}</span>
                      {s.current ? <span className="font-mono text-[0.75rem] uppercase tracking-widest text-[#8bcf16] block mt-1">sessão atual</span> : null}
                    </td>
                    <td className="font-mono text-sm text-muted-foreground">{maskIp(s.ip)}</td>
                    <td className="font-mono text-sm text-muted-foreground">{fmt(s.createdAt)}</td>
                    <td className="font-mono text-sm text-muted-foreground">{fmt(s.lastSeenAt)}</td>
                    <td className="font-mono text-sm text-muted-foreground">{fmt(s.expiresAt)}</td>
                    <td>
                      <button
                        type="button"
                        onClick={() => revokeSession(s.id, maskIp(s.ip))}
                        disabled={s.current}
                        aria-label={s.current ? "Sessão atual (não pode ser revogada)" : `Revogar sessão iniciada em ${fmt(s.createdAt)}`}
                        className="font-mono text-[0.75rem] uppercase font-bold py-1 px-3 border border-[#111] text-muted-foreground hover:border-[#dc2626] hover:text-destructive transition-colors disabled:text-muted-foreground disabled:hover:border-[#111]"
                      >
                        {s.current ? "Atual" : "Revogar"}
                      </button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <div className="admin-section-head">
          <div>
            <span className="admin-section-head__kicker">Autenticação</span>
            <h2 className="admin-section-head__title">Minhas passkeys</h2>
          </div>
          <div className="flex gap-2 flex-wrap">
            <button type="button" onClick={registerPasskey} disabled={busy} className="font-mono text-[0.75rem] uppercase font-bold py-1 px-3 border border-[#111] text-muted-foreground hover:border-[#8bcf16] hover:text-[#8bcf16] disabled:text-muted-foreground">
              {busy ? "Aguarde..." : "Cadastrar passkey"}
            </button>
            <button type="button" onClick={regenerateRecovery} className="font-mono text-[0.75rem] uppercase font-bold py-1 px-3 border border-[#111] text-muted-foreground hover:border-[#8bcf16] hover:text-[#8bcf16]">
              Regenerar códigos de recuperação
            </button>
          </div>
        </div>
        {passkeys.length === 0 ? (
          <p className="font-mono text-xs text-muted-foreground">Nenhuma passkey registrada. Use "Cadastrar passkey" neste dispositivo compatível (cancelamento e incompatibilidade são tratados).</p>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr><th>Nome</th><th>Criada</th><th>Último uso</th><th>Ações</th></tr>
              </thead>
              <tbody>
                {passkeys.map((p) => (
                  <tr key={p.id}>
                    <td className="font-mono text-sm text-white">{p.label || "Passkey"}</td>
                    <td className="font-mono text-sm text-muted-foreground">{fmt(p.createdAt)}</td>
                    <td className="font-mono text-sm text-muted-foreground">{fmt(p.lastUsedAt)}</td>
                    <td className="flex gap-2">
                      <button type="button" onClick={() => renamePasskey(p.id, p.label)} aria-label={`Renomear passkey ${p.label || "sem nome"}`} className="font-mono text-[0.75rem] uppercase font-bold py-1 px-3 border border-[#111] text-muted-foreground hover:border-[#8bcf16] hover:text-[#8bcf16]">Renomear</button>
                      <button type="button" onClick={() => removePasskey(p.id, p.label)} aria-label={`Remover passkey ${p.label || "sem nome"}`} className="font-mono text-[0.75rem] uppercase font-bold py-1 px-3 border border-[#111] text-muted-foreground hover:border-[#dc2626] hover:text-destructive">Remover</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
