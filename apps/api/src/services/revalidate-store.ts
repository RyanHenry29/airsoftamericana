// language: TS, file: apps/api/src/services/revalidate-store.ts, target: Fastify API (Node 22)
/**
 * Atualização imediata da vitrine após mudança no painel.
 *
 * A home da loja é ISR (Data Cache de 60s): banner/seção/configuração
 * salvos no admin levavam até 60s para aparecer. Depois de salvar uma
 * mutação de CMS, a API avisa a loja (`POST /api/revalidate`, segredo
 * compartilhado) e a loja purga a tag `store-home` + os caminhos — a
 * próxima visita já renderiza com o dado novo, sem redeploy e sem esperar
 * o TTL.
 *
 * Degradação honesta: sem `REVALIDATE_SECRET` no ambiente, isto é no-op e
 * vale o fallback do ISR de 60s. Falha de rede/timeout nunca derruba a
 * mutação do painel (a resposta do admin já foi gravada no banco).
 */
export const DEFAULT_STORE_REVALIDATE_URL =
  "https://airsoftamericana.vercel.app/api/revalidate";

export interface RevalidateDeps {
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
}

export async function notifyStoreRevalidate(
  paths: string[] = ["/"],
  deps: RevalidateDeps = {},
): Promise<boolean> {
  const env = deps.env ?? process.env;
  const secret = env.REVALIDATE_SECRET?.trim();
  if (!secret) return false;
  const url = env.STORE_REVALIDATE_URL?.trim() || DEFAULT_STORE_REVALIDATE_URL;
  const fetchImpl = deps.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-revalidate-secret": secret,
      },
      body: JSON.stringify({ paths }),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) {
      console.warn(`[revalidate-store] loja respondeu ${res.status} em ${url}`);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
