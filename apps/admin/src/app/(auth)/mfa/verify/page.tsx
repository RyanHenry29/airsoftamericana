"use client";

/**
 * Verificação do segundo fator já ativado.
 *
 * Três caminhos: código TOTP, código de recuperação (uso único) ou passkey.
 * A API devolve a sessão elevada em todos eles.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ApiError, adminJson, clearCsrfToken, messageOf } from "../../../../lib/api";

type MfaStatus = {
  mfaEnabled: boolean;
  sessionMfaVerified: boolean;
  hasTotp: boolean;
  passkeyCount: number;
};

export default function MfaVerifyPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"totp" | "recovery">("totp");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [passkeys, setPasskeys] = useState(0);

  useEffect(() => {
    let alive = true;
    async function boot() {
      try {
        const status = await adminJson<MfaStatus>("/api/admin/mfa/status");
        if (!alive) return;
        if (!status.mfaEnabled) {
          router.replace("/mfa/setup");
          return;
        }
        if (status.sessionMfaVerified) {
          router.replace("/dashboard");
          return;
        }
        setPasskeys(status.passkeyCount);
      } catch (e) {
        // Sessão caducada (ociosidade de 30 min): o formulário não tem como
        // verificar código nenhum — volta ao login em vez de deixar tela morta.
        if (e instanceof ApiError && e.status === 401 && e.code === "unauthorized") {
          router.replace("/login?expired=1");
          return;
        }
        if (alive) setError(messageOf(e, "Falha ao consultar a sessão."));
      } finally {
        if (alive) setLoading(false);
      }
    }
    boot();
    return () => {
      alive = false;
    };
  }, [router]);

  const verify = useCallback(async () => {
    const value = code.trim();
    if (!value) {
      setError("Informe o código.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const path =
        mode === "totp"
          ? "/api/admin/mfa/totp/verify"
          : "/api/admin/mfa/recovery/verify";
      await adminJson<{ ok: boolean }>(path, {
        method: "POST",
        body: JSON.stringify({ code: value }),
      });
      // A elevação rotaciona a sessão: o token CSRF em cache é do cookie antigo.
      clearCsrfToken();
      router.replace("/dashboard");
    } catch (e) {
      // Código errado é 401 mfa_invalid (fica na tela); sessão morta é 401
      // unauthorized (volta ao login — verificar de novo não resolve).
      if (e instanceof ApiError && e.status === 401 && e.code === "unauthorized") {
        router.replace("/login?expired=1");
        return;
      }
      setError(messageOf(e, "Código inválido."));
    } finally {
      setBusy(false);
    }
  }, [code, mode, router]);

  const usePasskey = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const { startAuthentication } = await import("@simplewebauthn/browser");
      const options = await adminJson<Record<string, unknown>>(
        "/api/admin/mfa/webauthn/auth/options",
        { method: "POST" },
      );
      const response = await startAuthentication({
        optionsJSON: options as never,
      });
      await adminJson<{ ok: boolean }>("/api/admin/mfa/webauthn/auth/verify", {
        method: "POST",
        body: JSON.stringify(response),
      });
      clearCsrfToken();
      router.replace("/dashboard");
    } catch (e) {
      setError(messageOf(e, "Não foi possível validar a passkey."));
    } finally {
      setBusy(false);
    }
  }, [router]);

  if (loading) {
    return (
      <main className="min-h-screen flex items-center justify-center px-6 py-16">
        <div className="skel h-40 w-full max-w-md" />
      </main>
    );
  }

  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-6 py-12">
      <div className="w-full max-w-md">
        <p className="font-mono text-[0.7rem] uppercase tracking-[0.28em] text-[#8bcf16] text-center">
          Verificação em duas etapas
        </p>
        <h1 className="font-display font-black text-3xl sm:text-4xl uppercase leading-none tracking-tighter text-foreground text-center mt-3">
          Confirme sua identidade
        </h1>
        <ol className="mt-6 space-y-2 text-sm text-[#9aa09a] max-w-sm mx-auto">
          <li><strong className="text-foreground">1.</strong> Abra o aplicativo autenticador no celular.</li>
          <li><strong className="text-foreground">2.</strong> {mode === "totp" ? "Digite o código de 6 dígitos que aparece para a Airsoft Americana." : "Digite um dos códigos de recuperação guardados na ativação."}</li>
        </ol>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            verify();
          }}
          className="border border-[#111] bg-[#050505] p-7 mt-6 space-y-5"
          noValidate
        >
          <div className="field">
            <label htmlFor="mfa-code">
              {mode === "totp" ? "Código do autenticador" : "Código de recuperação"}
            </label>
            <input
              id="mfa-code"
              inputMode={mode === "totp" ? "numeric" : "text"}
              autoComplete="one-time-code"
              autoFocus
              maxLength={mode === "totp" ? 6 : 12}
              className="input w-full text-center text-2xl tracking-[0.3em]"
              value={code}
              onChange={(e) =>
                setCode(
                  mode === "totp"
                    ? e.target.value.replace(/\D/g, "")
                    : e.target.value.trim(),
                )
              }
              placeholder={mode === "totp" ? "000000" : "ABCD1234EF"}
            />
          </div>

          {error ? (
            <p role="alert" className="text-destructive font-mono text-xs font-bold text-center">
              {error}
            </p>
          ) : null}

          <button type="submit" className="btn-primary w-full py-3" disabled={busy}>
            {busy ? "Verificando..." : "Confirmar"}
          </button>

          <div className="grid gap-2 pt-4 border-t border-[#111]">
            <button
              type="button"
              onClick={() => {
                setMode(mode === "totp" ? "recovery" : "totp");
                setCode("");
                setError("");
              }}
              className="btn-secondary w-full py-3"
            >
              {mode === "totp"
                ? "Usar código de recuperação"
                : "Usar código do autenticador"}
            </button>
            <button
              type="button"
              onClick={usePasskey}
              disabled={busy || passkeys === 0}
              className="btn-secondary w-full py-3 disabled:opacity-40"
            >
              {passkeys === 0 ? "Sem passkey registrada" : "Usar passkey"}
            </button>
            <Link
              href="/login"
              className="text-center font-mono text-[0.75rem] uppercase tracking-widest text-muted-foreground hover:text-[#8bcf16] transition-colors underline underline-offset-4 pt-2"
            >
              Voltar ao login
            </Link>
          </div>
        </form>
      </div>
    </main>
  );
}
