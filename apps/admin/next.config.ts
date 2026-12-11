import type { NextConfig } from "next";

// CSP conservadora (sem nonce), inventariada contra o uso real do painel:
// - 'unsafe-inline' em script/style: tema inline (layout.tsx), bootstrap/
//   flight inline do App Router e estilos inline de componentes.
// - next/font/google é self-hosted em build (woff2 em 'self'); fonts.gstatic
//   fica na diretiva só por defensivo, sem fetch runtime ao googleapis.
// - connect-src: cliente usa /api relativo via rewrite ('self'); API_ORIGIN
//   cobre o fallback absoluto (SSR/fetch direto). Sem ViaCEP/Supabase/Google
//   no painel — api.provedor.com nas telas de gateway é texto de config
//   (placeholder), o navegador não faz fetch para ele.
// - img-src https:/data:/blob:: imagens de produto remotas e rewritadas da
//   loja ('self' via /produtos/*) + preview blob: do ImagePicker (createObjectURL).
// - 'unsafe-eval' e ws:/wss: SÓ em dev (React Refresh/HMR do Next).
function originOf(raw: string): string | null {
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

const isDev = process.env.NODE_ENV !== "production";

// Proxy /api/* → API (mesmo padrão da loja): o painel fala com a API na mesma
// origem — cookie de sessão first-party, sem CORS e sem depender de env var
// embutida no build (NEXT_PUBLIC ausente derrubava o login apontando para
// localhost:4000). Em dev aponta para a API local; em produção, para a URL da
// API (API_PROXY_TARGET/NEXT_PUBLIC_API_URL sobrescrevem quando existirem).
const API_ORIGIN =
  process.env.API_PROXY_TARGET?.trim() ||
  process.env.NEXT_PUBLIC_API_URL?.trim() ||
  (process.env.NODE_ENV === "production"
    ? "https://airsoftamericana-api.vercel.app"
    : "http://localhost:4000");

// Imagens de produto moram no public da LOJA (public/produtos-migrados,
// public/produtos) e o banco guarda o caminho relativo ("/produtos-migrados/x.jpg").
// No painel esse caminho relativo resolve na origem do ADMIN, que não serve
// esses arquivos — a miniatura quebrava no editor de produto. O painel
// reproxyia os caminhos de asset da loja para a origem da loja (mesmo
// padrão do proxy /api/*), então o caminho gravado no banco funciona nos dois.
const STORE_ORIGIN =
  process.env.STORE_PROXY_TARGET?.trim() ||
  process.env.NEXT_PUBLIC_STORE_URL?.trim() ||
  process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
  (process.env.NODE_ENV === "production"
    ? "https://airsoftamericana.com.br"
    : "http://localhost:3000");

const connectOrigins = [
  "'self'",
  originOf(API_ORIGIN),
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
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
];

const config: NextConfig = {
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  // next/image no painel é só o logo local (/logo.png, width 40 no shell e
  // 64 no login); miniaturas de produto/banner são <img> puro, sem
  // otimizador. Por isso sem remotePatterns: nenhum src remoto passa pelo
  // next/image aqui (os paths /produtos* são resolvidos pela origem da
  // loja via rewrite abaixo, como <img> same-origin).
  images: {
    formats: ["image/avif", "image/webp"],
    // Sem uso atual de fill/sizes (só width fixo); conjunto enxuto para uso
    // futuro — fora os defaults 750/828/1080/2048/3840.
    deviceSizes: [640, 768, 1024, 1200, 1920],
    // Cobre width=40 (48/96) e width=64 (64/128) do logo em @1x/@2x.
    imageSizes: [32, 48, 64, 96, 128],
    minimumCacheTTL: 86400,
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async rewrites() {
    const store = STORE_ORIGIN.replace(/\/+$/, "");
    return [
      { source: "/api/:path*", destination: `${API_ORIGIN.replace(/\/+$/, "")}/api/:path*` },
      { source: "/produtos-migrados/:path*", destination: `${store}/produtos-migrados/:path*` },
      { source: "/produtos/:path*", destination: `${store}/produtos/:path*` },
    ];
  },
};

export default config;
