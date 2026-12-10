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

function sanitizePaths(input: unknown): string[] {
  if (!Array.isArray(input)) return ["/"];
  const valid = input.filter(
    (p): p is string =>
      typeof p === "string" && p.startsWith("/") && !p.startsWith("//") && p.length <= 200,
  );
  const unique = [...new Set(valid)].slice(0, 20);
  return unique.length > 0 ? unique : ["/"];
}

export async function POST(request: Request) {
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
