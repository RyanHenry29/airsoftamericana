// Backfill idempotente de entidades HTML no catálogo já gravado.
// Uso: CONFIRM_NORMALIZE_TEXT=1 npm run db:normalize-text --workspace @airsoft/api
import { getDb, closeDb } from "../db/index.js";
import { normalizeCatalogText } from "../services/catalog-text.js";

async function main() {
  if (process.env.CONFIRM_NORMALIZE_TEXT !== "1") {
    console.error(
      "Backfill de texto do catálogo não autorizado.\n" +
        "Rode com CONFIRM_NORMALIZE_TEXT=1. O comando só altera texto (nomes/descrições),\n" +
        "nunca preço, estoque, pedido ou credencial.",
    );
    process.exit(1);
  }

  const db = await getDb();
  try {
    const counts = await normalizeCatalogText(db);
    const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
    console.log(JSON.stringify({ ok: true, total, ...counts }, null, 2));
  } finally {
    await closeDb();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
