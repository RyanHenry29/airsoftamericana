// language: TS, file: apps/store/src/app/lib/merchant-feed.ts, target: Next.js App Router
// Feed de produtos para o Google Merchant Center (SEO-05): RSS 2.0 com
// namespace g:, gerado do catálogo pronto para venda. A conta do Merchant e a
// conferência da política do Google para réplicas são do lojista — o feed em
// si sai dos dados reais da loja (preço, estoque, imagem, condição).

export interface MerchantFeedProduct {
  slug: string;
  name: string;
  brandName?: string | null;
  condicao?: string;
  priceCents: number;
  available: number;
  images: Array<{ url: string }>;
  variants?: Array<{ sku: string; active: boolean }>;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function absoluteUrl(baseUrl: string, url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  return `${baseUrl}${url.startsWith("/") ? "" : "/"}${url}`;
}

export function buildMerchantFeed(products: MerchantFeedProduct[], baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  const items = products
    .filter((p) => p.priceCents > 0 && p.slug)
    .map((p) => {
      const sku = p.variants?.find((v) => v.active)?.sku || p.slug;
      const image = p.images?.find((i) => i.url)?.url;
      const condition = p.condicao === "usado" || p.condicao === "seminovo" ? "used" : "new";
      const lines = [
        "    <item>",
        `      <g:id>${escapeXml(sku)}</g:id>`,
        `      <g:title>${escapeXml(p.name)}</g:title>`,
        `      <g:link>${escapeXml(`${base}/${p.slug}`)}</g:link>`,
        ...(image ? [`      <g:image_link>${escapeXml(absoluteUrl(base, image))}</g:image_link>`] : []),
        `      <g:availability>${p.available > 0 ? "in_stock" : "out_of_stock"}</g:availability>`,
        `      <g:price>${(p.priceCents / 100).toFixed(2)} BRL</g:price>`,
        `      <g:condition>${condition}</g:condition>`,
        ...(p.brandName ? [`      <g:brand>${escapeXml(p.brandName)}</g:brand>`] : []),
        "    </item>",
      ];
      return lines.join("\n");
    });

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">`,
    "  <channel>",
    "    <title>Airsoft Americana</title>",
    `    <link>${escapeXml(base)}</link>`,
    "    <description>Catálogo de produtos da Airsoft Americana para o Google Merchant Center.</description>",
    `    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>`,
    ...items,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}
