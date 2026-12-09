// language: TS, file: apps/api/src/lib/cors-origin.ts, target: node
/**
 * Origens autorizadas a falar com a API pelo navegador (CORS).
 *
 * Por que lista fechada: o painel e a loja chamam a API pela MESMA origem —
 * o proxy `/api/*` do Next.js encaminha a chamada do servidor. Nenhum browser
 * fala cross-origin com a API. Refletir qualquer `Origin` com
 * `credentials: true` allowlist vazia = qualquer site lê respostas
 * autenticadas e dispara mutações no painel.
 *
 * A lista vem de `CORS_ORIGINS` (separada por vírgula). Fora de produção,
 * os endereços locais de dev entram sozinhos. Sem `Origin` não há CORS a
 * deciding: são chamadas server-to-server, curl ou testes.
 */
const DEV_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:3001",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
];

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\/+$/, "");
}

export function allowedOrigins(): Set<string> {
  const out = new Set<string>();
  for (const item of (process.env.CORS_ORIGINS ?? "").split(",")) {
    const normalized = normalize(item);
    if (normalized) out.add(normalized);
  }
  if (process.env.NODE_ENV !== "production") {
    for (const origin of DEV_ORIGINS) out.add(origin);
  }
  return out;
}

/** `true` quando a origem pode receber resposta com credencial. */
export function isOriginAllowed(origin: string | undefined | null): boolean {
  const value = normalize(String(origin ?? ""));
  if (!value) return true; // sem Origin não é cross-origin
  return allowedOrigins().has(value);
}

/** Cabeçalhos CORS para uma origem — vazio quando a origem não é autorizada. */
export function corsHeaders(origin: string | undefined | null): Record<string, string> {
  const value = normalize(String(origin ?? ""));
  if (!value || !isOriginAllowed(value)) return {};
  return {
    "access-control-allow-origin": value,
    "access-control-allow-credentials": "true",
    vary: "Origin",
  };
}
