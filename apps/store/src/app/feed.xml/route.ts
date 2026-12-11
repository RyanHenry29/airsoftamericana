// language: TS, file: apps/store/src/app/feed.xml/route.ts, target: Next.js App Router
// Feed do Google Merchant Center (SEO-05): gerado a cada requisição a partir
// do catálogo pronto para venda da API. Cache curto no cliente HTTP do Google.
import { API_URL, type StoreProduct } from "../lib/store";
import { buildMerchantFeed, type MerchantFeedProduct } from "../lib/merchant-feed";

export const dynamic = "force-dynamic";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://airsoftamericana.vercel.app").replace(/\/+$/, "");
const MAX_PAGES = 100;

export async function GET(): Promise<Response> {
  try {
    const products: MerchantFeedProduct[] = [];
    let page = 1;
    let pages = 1;
    do {
      const res = await fetch(`${API_URL}/api/store/products?limit=100&page=${page}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`API de produtos respondeu ${res.status}`);
      const json = (await res.json()) as { items?: StoreProduct[]; pages?: number };
      pages = Math.min(Number(json.pages ?? 1) || 1, MAX_PAGES);
      for (const item of json.items ?? []) {
        products.push({
          slug: item.slug,
          name: item.name,
          brandName: item.brandName,
          condicao: item.condicao,
          priceCents: item.priceCents,
          available: item.available,
          images: item.images ?? [],
          variants: item.variants ?? [],
        });
      }
      page += 1;
    } while (page <= pages);

    const xml = buildMerchantFeed(products, SITE_URL);
    return new Response(xml, {
      headers: {
        "content-type": "application/rss+xml; charset=utf-8",
        "cache-control": "public, max-age=3600",
      },
    });
  } catch {
    return new Response("Feed temporariamente indisponível.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "retry-after": "300" },
    });
  }
}
