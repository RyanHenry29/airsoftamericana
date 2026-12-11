// language: TS, file: apps/api/src/lib/client-ip.ts, target: node
/**
 * IP do cliente — confiável o bastante para rate limit, lockout e auditoria.
 *
 * Headers de proxy (`x-real-ip` / `x-forwarded-for`) só são honrados quando
 * o deploy está atrás de uma borda conhecida: Vercel (`VERCEL=1`, a borda
 * sobrescreve esses headers) ou opt-in explícito `TRUST_PROXY_HEADERS=1`.
 * Sem isso, um cliente falaria qualquer IP e dissolveria todos os baldes
 * de rate-limit por IP. Candidatos passam por validação de formato (isIP).
 *
 * Ordem (com proxy confiável): `x-real-ip` -> último item de
 * `x-forwarded-for` (a borda anexa no fim) -> socket. Sem proxy confiável:
 * só o socket.
 */
import { isIP } from "node:net";

function proxyHeadersTrusted(): boolean {
  return process.env.VERCEL === "1" || process.env.TRUST_PROXY_HEADERS === "1";
}

export function clientIp(
  headers: Record<string, string | string[] | undefined> | undefined,
  fallback?: string,
): string {
  const first = (name: string): string => {
    const value = headers?.[name];
    return Array.isArray(value) ? String(value[0] ?? "") : String(value ?? "");
  };

  if (proxyHeadersTrusted()) {
    const real = first("x-real-ip").trim();
    if (real && isIP(real)) return real;

    const forwarded = first("x-forwarded-for")
      .split(",")
      .map((part) => part.trim())
      .filter((part) => isIP(part) === 4 || isIP(part) === 6);
    if (forwarded.length > 0) return forwarded[forwarded.length - 1]!;
  }

  const fb = (fallback ?? "").trim();
  return isIP(fb) ? fb : "desconhecido";
}
