"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import {
  API_URL,
  clearCsrfToken,
  messageOf,
  parseApiError,
} from "../../../lib/api";

type LoginPayload = {
  user?: { id: string; name: string; email: string; role: string };
  mfaRequired?: boolean;
  mfaSetupRequired?: boolean;
};

type FieldErrors = { email?: string; password?: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function validate(data: { email: string; password: string }): FieldErrors {
  const errors: FieldErrors = {};
  const email = data.email.trim();
  if (!email) errors.email = "Informe o e-mail.";
  else if (!EMAIL_RE.test(email)) errors.email = "Informe um e-mail válido.";
  if (!data.password) errors.password = "Informe a senha.";
  return errors;
}

export function AdminLoginForm() {
  const router = useRouter();
  const search = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [reveal, setReveal] = useState(false);
  const [data, setData] = useState({ email: "", password: "" });

  useEffect(() => {
    if (search.get("expired") === "1") {
      setError("Sessão expirada. Entre no painel novamente.");
    }
  }, [search]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Submissão duplicada bloqueada: enquanto está em voo, o botão está
    // desabilitado e o guard impede um segundo POST da mesma tentativa.
    if (busy) return;
    setError("");
    setNotice("");

    const errors = validate(data);
    setFieldErrors(errors);
    if (errors.email || errors.password) {
      setError(errors.email ?? errors.password ?? "Revise os campos indicados.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/api/auth/admin-login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          email: data.email.trim().toLowerCase(),
          password: data.password,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as LoginPayload &
        Record<string, unknown>;
      if (!res.ok) {
        if (res.status === 429) {
          setError(
            "Muitas tentativas. Aguarde alguns minutos antes de tentar novamente.",
          );
          return;
        }
        if (res.status === 403) {
          setError(
            messageOf(parseApiError(json, res.status), "Acesso não permitido."),
          );
          return;
        }
        // 401 aqui é credencial recusada na tela de login — nunca "sessão
        // expirada" (messageOf reserva essa frase para sessão caducada).
        if (res.status === 401) {
          const err = parseApiError(json, res.status);
          setError(
            err.message && !err.message.startsWith("Sessão expirada")
              ? err.message
              : "E-mail ou senha incorretos.",
          );
          return;
        }
        // 5xx: instabilidade do serviço de autenticação — mensagem de ação,
        // sem vazar status, código interno ou stack trace ao operador.
        if (res.status >= 500) {
          setError(
            "Serviço de autenticação indisponível no momento. Aguarde alguns segundos e tente novamente.",
          );
          return;
        }
        setError(
          messageOf(
            parseApiError(json, res.status),
            "Não foi possível entrar. Revise os dados e tente novamente.",
          ),
        );
        return;
      }
      // O login rotaciona a sessão: o token CSRF em cache pertence à anterior.
      clearCsrfToken();
      setNotice("Acesso confirmado. Entrando…");
      // O painel só abre depois do segundo fator: setup pendente ou
      // verificação pendente mandam o operador para a tela certa.
      if (json.mfaSetupRequired) {
        router.replace("/mfa/setup");
        return;
      }
      if (json.mfaRequired) {
        router.replace("/mfa/verify");
        return;
      }
      router.replace("/dashboard");
      router.refresh();
    } catch {
      setError(
        "Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.",
      );
    } finally {
      setBusy(false);
    }
  }

  const describedBy = (key: keyof FieldErrors) =>
    fieldErrors[key] ? `${key}-error` : undefined;

  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
      <div className="field">
        <label htmlFor="email">E-mail</label>
        <input
          id="email"
          type="email"
          className="input w-full"
          autoComplete="email"
          required
          aria-invalid={fieldErrors.email ? true : undefined}
          aria-describedby={describedBy("email")}
          value={data.email}
          onChange={(e) => setData({ ...data, email: e.target.value })}
          placeholder="operador@airsoftamericana.com.br"
        />
        {fieldErrors.email && (
          <p id="email-error" className="mt-1.5 text-xs font-semibold text-destructive">
            {fieldErrors.email}
          </p>
        )}
      </div>

      <div className="field">
        <label htmlFor="password">Senha</label>
        <div className="relative">
          <input
            id="password"
            type={reveal ? "text" : "password"}
            className="input w-full pr-12"
            autoComplete="current-password"
            required
            aria-invalid={fieldErrors.password ? true : undefined}
            aria-describedby={describedBy("password")}
            value={data.password}
            onChange={(e) => setData({ ...data, password: e.target.value })}
            placeholder="Sua senha"
          />
          <button
            type="button"
            onClick={() => setReveal((v) => !v)}
            aria-label={reveal ? "Ocultar" : "Exibir"}
            title={reveal ? "Ocultar senha" : "Mostrar senha"}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-muted-foreground transition-colors hover:text-[#8bcf16] focus-visible:text-[#8bcf16]"
          >
            {reveal ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        {fieldErrors.password && (
          <p
            id="password-error"
            className="mt-1.5 text-xs font-semibold text-destructive"
          >
            {fieldErrors.password}
          </p>
        )}
      </div>

      {error && (
        <p
          role="alert"
          className="admin-notice admin-notice--err mb-0"
          style={{ marginBottom: 0 }}
        >
          {error}
        </p>
      )}
      {!error && notice && (
        <p role="status" className="admin-notice admin-notice--ok" style={{ marginBottom: 0 }}>
          {notice}
        </p>
      )}

      <button
        type="submit"
        className="btn-primary w-full py-3"
        disabled={busy}
        aria-busy={busy}
      >
        {busy ? (
          <>
            <Loader2 size={16} className="mr-2 animate-spin" aria-hidden="true" />
            Entrando…
          </>
        ) : (
          "Entrar no Sistema"
        )}
      </button>

      <p className="text-center font-mono text-[0.7rem] uppercase tracking-widest text-muted-foreground">
        Acesso restrito a operadores · verificação em duas etapas obrigatória
      </p>
    </form>
  );
}
