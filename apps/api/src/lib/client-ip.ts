// language: TS, file: apps/api/src/lib/client-ip.ts, target: node
/**
 * IP do cliente — confiável o bastante para rate limit, lockout e auditoria.
 *
 * O header `x-forwarded-for` é Controlado pelo cliente: ele pode prefixar
 * valores falsos. A borda (Vercel) ANEXA o IP real no final da cadeia — por
 * isso o último elemento é o que a borda viu. O `x-real-ip` é escrito pela
 * própria borda e não é falsificável pelo cliente.
 *
 * Ordem: `x-real-ip` -> último item do `x-forwarded-for` -> socket.
 * Se a borda não normalizar o header, o fallback do socket preserva a
 * unicidade do balde (perde granularidade, não a proteção).
 */
export function clientIp(
  headers: Record<string, string | string[] | undefined> | undefined,
  fallback?: string,
): string {
  const first = (name: string): string => {
    const value = headers?.[name];
    return Array.isArray(value) ? String(value[0] ?? "") : String(value ?? "");
  };

  const real = first("x-real-ip").trim();
  if (real) return real;

  const forwarded = first("x-forwarded-for")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (forwarded.length > 0) return forwarded[forwarded.length - 1]!;

  return (fallback ?? "desconhecido").trim() || "desconhecido";
}
