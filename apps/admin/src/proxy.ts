// language: TS, file: apps/admin/src/proxy.ts, target: Next.js 16 (convenção proxy.js)
import { NextResponse, type NextRequest } from "next/server";

/**
 * Gate de servidor do painel.
 *
 * Antes de servir qualquer página de `(panel)`, valida a sessão com a API
 * (`/api/admin/me` encaminhando o cookie `aa_session`). Ocultar a sidebar no
 * cliente não é controle de acesso: aqui a rota protegida só renderiza com
 * sessão válida — e o gate de MFA (setup/verificação pendente) também roda
 * no servidor, não só no cliente.
 *
 * Camadas seguintes continuam de pé: cada chamada de dados passa pelo
 * authMiddleware + adminGuard da API. Se a API estiver indisponível, o
 * proxy NÃO bloqueia o HTML (fail-open de disponibilidade) — sem sessão
 * válida a API segue recusando todos os dados com 401.
 */

// Mesma resolução de origem do rewrite em next.config.ts: proxy do Next e
// gate apontam sempre para o mesmo destino — um valor de env só pode mudar
// os dois juntos.
const API_ORIGIN =
  process.env.API_PROXY_TARGET?.trim() ||
  process.env.NEXT_PUBLIC_API_URL?.trim() ||
  (process.env.NODE_ENV === "production"
    ? "https://airsoftamericana-api.vercel.app"
    : "http://localhost:4000");

const SESSION_COOKIE = "aa_session";

/** Telas que existem sem sessão: autenticação, MFA e aceite de convite. */
export function isPublicPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/login" ||
    pathname.startsWith("/mfa/") ||
    pathname.startsWith("/convite")
  );
}

export type ProbeResult =
  | "authenticated" // sessão válida e MFA concluído
  | "unauth" // sem sessão, sessão expirada ou revogada
  | "mfa-setup" // sessão válida, MFA nunca configurado
  | "mfa-verify" // sessão válida, MFA ainda não verificado nesta sessão
  | "unknown"; // API indisponível — decisão de disponibilidade, não de identidade

export type GateDecision =
  | { action: "allow" }
  | { action: "redirect"; path: string };

/**
 * Decisão pura do gate — separada do fetch para ser testável sem rede.
 *
 * `hadSession` distingue "nunca entrou" (redirect limpo) de "sessão
 * caducada" (redirect com o aviso `expired=1`).
 */
export function decideGate(
  pathname: string,
  hadSession: boolean,
  probe: ProbeResult,
): GateDecision {
  if (isPublicPath(pathname)) return { action: "allow" };
  switch (probe) {
    case "authenticated":
      return { action: "allow" };
    case "mfa-setup":
      return { action: "redirect", path: "/mfa/setup" };
    case "mfa-verify":
      return { action: "redirect", path: "/mfa/verify" };
    case "unauth":
      return {
        action: "redirect",
        path: hadSession ? "/login?expired=1" : "/login",
      };
    case "unknown":
      // API fora do ar: serve a página. Os dados continuam protegidos na
      // API (401) e o gate do cliente redireciona quando a falha for de
      // sessão. Bloquear aqui trocaria uma indisponibilidade de dados por
      // um outage total do painel.
      return { action: "allow" };
  }
}

/** Sonda de sessão: mesmo contrato do authMiddleware da API. */
export async function probeSession(
  cookieValue: string,
  signal?: AbortSignal,
): Promise<ProbeResult> {
  try {
    const res = await fetch(`${API_ORIGIN}/api/admin/me`, {
      headers: { cookie: `${SESSION_COOKIE}=${cookieValue}` },
      cache: "no-store",
      signal,
    });
    if (res.status === 401) return "unauth";
    if (res.status === 403) {
      const body = (await res.json().catch(() => null)) as {
        error?: { code?: string; message?: string };
        code?: string;
        message?: string;
      } | null;
      const marker = `${body?.error?.message ?? body?.message ?? ""} ${
        body?.error?.code ?? body?.code ?? ""
      }`;
      if (marker.includes("MFA_SETUP_REQUIRED")) return "mfa-setup";
      if (marker.includes("MFA_VERIFY_REQUIRED")) return "mfa-verify";
      // 403 de RBAC: a identidade está estabelecida (a rota só é negada
      // depois do authMiddleware) — a página trata a permissão.
      return "authenticated";
    }
    // 200 (e qualquer outro 2xx): sessão válida.
    return res.ok ? "authenticated" : "unknown";
  } catch {
    return "unknown";
  }
}

export default async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  if (isPublicPath(pathname)) return NextResponse.next();

  const session = request.cookies.get(SESSION_COOKIE)?.value;
  const probe = session ? await probeSession(session) : "unauth";
  const decision = decideGate(pathname, Boolean(session), probe);

  if (decision.action === "allow") return NextResponse.next();
  return NextResponse.redirect(new URL(decision.path, request.url));
}

export const config = {
  // Roda em toda rota de página, exceto proxy da API, assets e arquivos de
  // metadados. As telas públicas são filtradas dentro da função.
  matcher: [
    "/((?!api|_next/static|_next/image|favicon|robots\\.txt|icon\\.png|apple-icon\\.png|logo\\.png).*)",
  ],
};
