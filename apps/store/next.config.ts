// language: TS, file: apps/store/next.config.ts, target: Next.js App Router
import type { NextConfig } from "next";

const API_ORIGIN =
  process.env.API_PROXY_TARGET?.trim() ||
  process.env.NEXT_PUBLIC_API_URL?.trim() ||
  (process.env.NODE_ENV === "production"
    ? "https://airsoftamericana-api.vercel.app"
    : "http://localhost:4000");

// CSP conservadora (sem nonce), inventariada contra o uso real da loja:
// - 'unsafe-inline' em script/style: tema inline (layout.tsx), JSON-LD
//   escapado (\u003c) e bootstrap/flight inline do App Router; estilos inline
//   do framer-motion/inline <style> do next/font.
// - next/font/google é self-hosted em build (woff2 em 'self'); fonts.gstatic
//   fica na diretiva só por defensivo, sem fetch runtime ao googleapis.
// - connect-src: cliente usa /api relativo via rewrite ('self'); API_ORIGIN
//   cobre o fallback absoluto; ViaCEP é fetch de cliente (lib/viacep.ts, usado
//   no checkout/conta); origem do Supabase cobre o authorize do GoogleAuth
//   (redirect top-level hoje — não governado por CSP, mantida por defensivo).
// - img-src https:/data:/blob:: remotePatterns ** do next/image + imagens
//   remotas diretas; data: do opengraph-image.
// - 'unsafe-eval' e ws:/wss: SÓ em dev (React Refresh/HMR do Next).
function originOf(raw: string): string | null {
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

const isDev = process.env.NODE_ENV !== "production";
const connectOrigins = [
  "'self'",
  originOf(API_ORIGIN),
  originOf(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      "https://psswdwsvybsqrflhpuqx.supabase.co",
  ),
  "https://viacep.com.br",
  ...(isDev ? ["ws:", "wss:"] : []),
].filter((value): value is string => Boolean(value));

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data: https://fonts.gstatic.com",
  `connect-src ${connectOrigins.join(" ")}`,
  "frame-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // Dev: permite HMR/recursos de dev a partir de 127.0.0.1 (Lighthouse/CI
  // locais) — sem isso o upgrade WebSocket é rejeitado e polui o console.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  images: {
    // Next 16 exige allowlist: quality fora da lista é coagido para o valor
    // mais próximo e vira 400 em requisição direta a /_next/image.
    // 75 = cards/miniaturas · 82 = card da vitrine · 85 = galeria do PDP · 90 = hero.
    qualities: [75, 82, 85, 90],
    // Fontes reais: public/produtos e produtos-migrados (590 jpg · 305 webp ·
    // 41 png, nomes com hash, imutáveis). AVIF primeiro (via Accept do
    // browser), WebP como fallback; sem match, fica o formato da fonte.
    formats: ["image/avif", "image/webp"],
    // Breakpoints do layout: 640 (mobile) · 768 (blog/hero mobile) · 900
    // (layout.css) · 1024 (ProductCard/Gallery) · 1200 (mega menu) · 1320
    // (--shell) · 1920 (largura padrão do hero, sizes="100vw"). Fora os
    // defaults 750/828/1080/2048/3840, sem uso no CSS nem em sizes="".
    deviceSizes: [640, 768, 900, 1024, 1200, 1320, 1920],
    // 64 = placeholder blur do hero (/_next/image?w=64); 80 = thumbs da
    // galeria do PDP; 256/384 = QuickView 260px e DeptStrip 320px; 32–128 =
    // logo do header (52/68px) e afins. Todos < menor deviceSize (640).
    imageSizes: [32, 48, 64, 80, 96, 128, 256, 384],
    // 24h: arquivo com hash não muda; banner trocado no mesmo path via
    // painel fica stale por no máximo 1 dia. (Default do Next 16: 14400.)
    minimumCacheTTL: 86400,
    // Só hosts com evidência de uso como fonte de imagem do catálogo:
    // bucket Supabase de produtos (docs/migration/bucket-produtos.config.json),
    // uploads legados do WP (apps/api/src/cli/rehost-product-images.ts — o
    // rehost só rodou no PGlite local) e CDN TiendaNube pré-migração
    // (docs/AUDITORIA-FASE1-GMTATICO.md). O fluxo atual grava path relativo
    // (/produtos-migrados/<hash>.jpg), que não precisa de remotePattern.
    remotePatterns: [
      {
        protocol: "https",
        hostname: "psswdwsvybsqrflhpuqx.supabase.co",
        pathname: "/storage/v1/object/public/produtos/**",
      },
      { protocol: "https", hostname: "airsoftamericana.com.br", pathname: "/wploja20/**" },
      { protocol: "https", hostname: "acdn-us.mitiendanube.com", pathname: "/**" },
      { protocol: "http", hostname: "localhost", pathname: "/**" },
    ],
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
    ];
  },
  async redirects() {
    return [
      // A seção de departamentos saiu do site: o slug antigo é slug de
      // categoria (mesma árvore) — 308 direto para o catálogo filtrado.
      {
        source: "/departamento/:slug",
        destination: "/catalogo?categoria=:slug",
        permanent: true,
      },
      // URLs do WordPress antigo. O catálogo importado usa o mesmo slug de
      // produto na raiz, então a URL velha só precisa perder o prefixo.
      // /produto/<slug>/ (com barra) é o formato que o WP publicava.
      {
        source: "/produto/:slug/",
        destination: "/:slug",
        permanent: true,
      },
      {
        source: "/produto/:slug",
        destination: "/:slug",
        permanent: true,
      },
      // Páginas institucionais do WP com nome próprio.
      { source: "/politica-de-privacidade", destination: "/privacidade", permanent: true },
      { source: "/politica-de-privacidade/", destination: "/privacidade", permanent: true },
      { source: "/minha-conta", destination: "/conta", permanent: true },
      { source: "/minha-conta/", destination: "/conta", permanent: true },
      { source: "/contato", destination: "/atendimento", permanent: true },
      { source: "/contato/", destination: "/atendimento", permanent: true },
      // SEO-01: padrões do WooCommerce real (categoria, carrinho, checkout, paginação).
      { source: "/categoria-produto/:slug/", destination: "/catalogo?categoria=:slug", permanent: true },
      { source: "/categoria-produto/:slug", destination: "/catalogo?categoria=:slug", permanent: true },
      { source: "/categoria-produto/:top/:slug/", destination: "/catalogo?categoria=:slug", permanent: true },
      { source: "/categoria-produto/:top/:slug", destination: "/catalogo?categoria=:slug", permanent: true },
      { source: "/carrinho/", destination: "/cart", permanent: true },
      { source: "/carrinho", destination: "/cart", permanent: true },
      { source: "/finalizar-compra/", destination: "/checkout", permanent: true },
      { source: "/finalizar-compra", destination: "/checkout", permanent: true },
      { source: "/page/:n/", destination: "/catalogo?page=:n", permanent: true },
      { source: "/page/:n", destination: "/catalogo?page=:n", permanent: true },
      { source: "/pagina-exemplo", destination: "/", permanent: true },
      { source: "/pagina-exemplo/", destination: "/", permanent: true },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${API_ORIGIN.replace(/\/+$/, "")}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
