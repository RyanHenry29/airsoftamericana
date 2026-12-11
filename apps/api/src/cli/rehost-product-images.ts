// language: TS, file: apps/api/src/cli/rehost-product-images.ts, target: tsx (apps/api)
/**
 * CAT-04 (local): baixa as imagens ainda hospedadas no domínio antigo para
 * apps/store/public/produtos-migrados/ e atualiza product_images.url para o
 * caminho local. Só roda no PGlite local (DATABASE_URL vazia) e com a API
 * parada (lock do PGlite). Idempotente: URL já local é ignorada.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq, like } from "drizzle-orm";
import { getDb, closeDb, schema } from "../db/index.js";

if ((process.env.DATABASE_URL ?? "").trim()) {
  console.error("RECUSADO: DATABASE_URL definida — rehost só no PGlite local.");
  process.exit(1);
}

const OLD_PREFIX = "https://airsoftamericana.com.br/";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(HERE, "../../../store/public/produtos-migrados");
const EXT_BY_TYPE: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
};
const CONCURRENCY = 8;

function fileNameFor(url: string, contentType: string): string {
  const hash = createHash("sha256").update(url).digest("hex").slice(0, 20);
  const byType = EXT_BY_TYPE[contentType.split(";")[0]!.trim().toLowerCase()];
  if (byType) return `${hash}${byType}`;
  const ext = path.extname(new URL(url).pathname).toLowerCase();
  return `${hash}${[".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"].includes(ext) ? ext : ".jpg"}`;
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const db = await getDb();
  try {
    const rows = await db
      .select({ id: schema.productImages.id, url: schema.productImages.url })
      .from(schema.productImages)
      .where(like(schema.productImages.url, `${OLD_PREFIX}%`));

    const byUrl = new Map<string, string[]>();
    for (const r of rows) {
      const list = byUrl.get(r.url) ?? [];
      list.push(r.id);
      byUrl.set(r.url, list);
    }
    console.log(`Imagens do domínio antigo: ${byUrl.size} URLs únicas (${rows.length} registros)`);

    let downloaded = 0;
    let reused = 0;
    let updatedRows = 0;
    let bytes = 0;
    const failures: string[] = [];
    const entries = [...byUrl.entries()];
    let cursor = 0;

    async function worker() {
      while (cursor < entries.length) {
        const index = cursor++;
        const [url, ids] = entries[index]!;
        try {
          const res = await fetch(url, {
            signal: AbortSignal.timeout(30_000),
            headers: { "user-agent": "Mozilla/5.0 AirsoftAmericana-Migracao/1.0" },
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const type = res.headers.get("content-type") ?? "";
          if (!type.toLowerCase().startsWith("image/")) throw new Error(`content-type ${type || "ausente"}`);
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length === 0 || buf.length > 10 * 1024 * 1024) throw new Error(`tamanho inválido ${buf.length}`);
          const file = fileNameFor(url, type);
          const full = path.join(OUT_DIR, file);
          if (await exists(full)) reused++;
          else {
            await writeFile(full, buf);
            downloaded++;
            bytes += buf.length;
          }
          const localUrl = `/produtos-migrados/${file}`;
          for (const id of ids) {
            await db.update(schema.productImages).set({ url: localUrl }).where(eq(schema.productImages.id, id));
            updatedRows++;
          }
        } catch (err) {
          failures.push(`${url} — ${err instanceof Error ? err.message : String(err)}`);
        }
        if ((index + 1) % 50 === 0) console.log(`  ${index + 1}/${entries.length}…`);
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    console.log(
      `RESULT_JSON=${JSON.stringify({ uniqueUrls: byUrl.size, rows: rows.length, downloaded, reused, updatedRows, failures: failures.slice(0, 20), failureCount: failures.length, megabytes: Math.round(bytes / 1024 / 1024) })}`,
    );
  } finally {
    await closeDb();
  }
}

main().catch(async (err) => {
  console.error("FALHOU:", err);
  try { await closeDb(); } catch { /* ignore */ }
  process.exit(1);
});
