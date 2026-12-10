// language: TS, file: apps/store/src/app/api/revalidate/route.ts, target: Next.js App Router (Node runtime)
/**
 * Purga sob demanda disparada pela API a cada mudança de CMS no painel
 * (banner, seção da home, configurações). A home é ISR de 60s; com este
 * endpoint, salvar no admin reflete na vitrine na próxima visita, sem
 * esperar o TTL e sem redeploy.
 *
 * Segredo: header `x-revalidate-secret` == env REVALIDATE_SECRET (o mesmo
 * valor configurado no projeto da API). Sem a env, o endpoint responde 503
 * e vale só o TTL — nunca purga sem segredo.
 */
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function secretOk(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Só caminhos públicos conhecidos (ou slug de produto em segmento único):
// caminho arbitrário nunca entra — a API hoje só manda "/", a lista existe
// para purge futuro de páginas específicas sem abrir a porteira.
const ALLOWED_PATHS = new Set([
  "/",
  "/sitemap.xml",
  "/catalogo",
  "/atendimento",
  "/frete",
  "/termos",
  "/privacidade",
  "/rastreamento",
  "/institucional",
  "/por-que-comprar",
  "/guia",
  "/blog",
  "/login",
  "/cadastro",
  "/entrar",
  "/conta",
  "/carrinho",
  "/checkout",
  "/busca",
]);
const SLUG_PATH = /^\/[a-z0-9][a-z0-9\-]{1,119}$/;

function sanitizePaths(input: unknown): string[] {
  if (!Array.isArray(input)) return ["/"];
  const valid = input.filter(
    (p): p is string =>
      typeof p === "string" && (ALLOWED_PATHS.has(p) || SLUG_PATH.test(p)),
  );
  const unique = [...new Set(valid)].slice(0, 20);
  return unique.length > 0 ? unique : ["/"];
}

// Teto de tentativas por IP (memória do processo; em serverless é
// best-effort por instância — o segredo continua sendo a trava real).
const hits = new Map<string, number[]>();
const WINDOW_MS = 60_000;
const MAX_HITS = 30;

function rateLimited(request: Request): boolean {
  const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || "unknown";
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 1000) hits.clear();
  return list.length > MAX_HITS;
}

export async function POST(request: Request) {
  if (rateLimited(request)) {
    return NextResponse.json(
      { revalidated: false, error: "rate_limited" },
      { status: 429, headers: { "retry-after": "60" } },
    );
  }
  const secret = process.env.REVALIDATE_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { revalidated: false, error: "revalidate_not_configured" },
      { status: 503 },
    );
  }
  if (!secretOk(request.headers.get("x-revalidate-secret"), secret)) {
    return NextResponse.json({ revalidated: false, error: "unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as { paths?: unknown };
  const paths = sanitizePaths(body.paths);
  const purged = new Set<string>(paths);
  purged.add("/sitemap.xml");

  // Tag única dos fetches públicos da vitrine (storeGet/sitemap): purgar a
  // tag limpa o Data Cache inteiro de uma vez; os caminhos limpam o HTML
  // já renderizado. "/" purga também o layout (settings no head/rodapé).
  revalidateTag("store-home", { expire: 0 });
  for (const path of purged) {
    if (path === "/") {
      revalidatePath("/", "layout");
    } else {
      revalidatePath(path);
    }
  }

  return NextResponse.json({ revalidated: true, paths: [...purged] });
}
