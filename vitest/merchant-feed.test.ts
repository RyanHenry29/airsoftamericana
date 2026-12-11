// language: TS, file: vitest/merchant-feed.test.ts, target: vitest (raiz)
// SEO-05: feed do Merchant Center a partir do builder puro da loja.
import { describe, it, expect } from "vitest";
import { buildMerchantFeed } from "../apps/store/src/app/lib/merchant-feed";

describe("buildMerchantFeed", () => {
  it("gera RSS com namespace g:, preço formatado, estoque e condição", () => {
    const xml = buildMerchantFeed(
      [
        {
          slug: "replica-aeg-x",
          name: "Réplica AEG X & Pro",
          brandName: "Marca Y",
          condicao: "novo",
          priceCents: 129990,
          available: 3,
          images: [{ url: "/uploads/x.webp" }],
          variants: [{ sku: "AEG-X-1", active: true }],
        },
        {
          slug: "pistola-usada",
          name: "Pistola seminova",
          condicao: "seminovo",
          priceCents: 45000,
          available: 0,
          images: [],
          variants: [],
        },
      ],
      "https://loja.example.com/",
    );

    expect(xml).toContain('xmlns:g="http://base.google.com/ns/1.0"');
    expect(xml).toContain("<g:id>AEG-X-1</g:id>");
    expect(xml).toContain("<g:title>Réplica AEG X &amp; Pro</g:title>");
    expect(xml).toContain("<g:link>https://loja.example.com/replica-aeg-x</g:link>");
    expect(xml).toContain("<g:image_link>https://loja.example.com/uploads/x.webp</g:image_link>");
    expect(xml).toContain("<g:availability>in_stock</g:availability>");
    expect(xml).toContain("<g:price>1299.90 BRL</g:price>");
    expect(xml).toContain("<g:brand>Marca Y</g:brand>");
    expect(xml).toContain("<g:condition>new</g:condition>");
    expect(xml).toContain("<g:availability>out_of_stock</g:availability>");
    expect(xml).toContain("<g:condition>used</g:condition>");
    // Sem foto: nenhum image_link vazio.
    expect(xml).not.toContain("<g:image_link></g:image_link>");
  });

  it("ignora produto sem preço (gate de catálogo deveria barrar antes)", () => {
    const xml = buildMerchantFeed(
      [{ slug: "sem-preco", name: "Sem preço", priceCents: 0, available: 1, images: [] }],
      "https://loja.example.com",
    );
    expect(xml).not.toContain("sem-preco");
    expect(xml).toContain("</channel>");
  });
});
