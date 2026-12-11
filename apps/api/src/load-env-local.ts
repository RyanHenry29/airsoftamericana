// language: TS, file: apps/api/src/load-env-local.ts, target: Node (dev local)
// Carrega apps/api/.env.local e .env (nessa ordem) para process.env ANTES de
// qualquer módulo de config ser avaliado — ver primeiro import de src/cli.ts.
// Só preenche ausentes (env real/deploy sempre vence). Em test, não lê nada:
// a suíte é hermética e usa os defaults do config.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Parser mínimo de .env: linhas KEY=valor, ignora comentários/vazias, tira aspas. */
export function parseEnvContent(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const cleaned = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eq = cleaned.indexOf("=");
    if (eq <= 0) continue;
    const key = cleaned.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = cleaned.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

if (process.env.NODE_ENV !== "test") {
  const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  for (const name of [".env.local", ".env"]) {
    const file = path.join(apiRoot, name);
    if (!existsSync(file)) continue;
    try {
      for (const [key, value] of Object.entries(parseEnvContent(readFileSync(file, "utf8")))) {
        if (process.env[key] === undefined) process.env[key] = value;
      }
    } catch {
      // arquivo ilegível não pode derrubar a API; deploy injeta env de verdade
    }
  }
}
