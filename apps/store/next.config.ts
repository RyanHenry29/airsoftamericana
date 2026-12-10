// language: TS, file: apps/store/next.config.ts, target: Next.js App Router
import type { NextConfig } from "next";

const API_ORIGIN =
  process.env.API_PROXY_TARGET?.trim() ||
  process.env.NEXT_PUBLIC_API_URL?.trim() ||
  (process.env.NODE_ENV === "production"
    ? "https://airsoftamericana-api.vercel.app"
    : "http://localhost:4000");

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  images: {
    // Next 16 exige allowlist: quality fora da lista é coagido para o valor
    // mais próximo e vira 400 em requisição direta a /_next/image.
    // 75 = cards/miniaturas · 82 = card da vitrine · 85 = galeria do PDP · 90 = hero.
    qualities: [75, 82, 85, 90],
    remotePatterns: [
      { protocol: "https", hostname: "**" },
      { protocol: "http", hostname: "localhost" },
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
