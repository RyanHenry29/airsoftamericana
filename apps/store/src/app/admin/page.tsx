import type { Metadata } from "next";
import { redirect } from "next/navigation";

// Acesso administrativo apenas por URL direta (sem botão/link na loja),
// ex.: http://localhost:3000/admin em dev ou https://airsoftamericana.vercel.app/admin em prod.
// Redireciona para o serviço admin (porta 3001 em dev / NEXT_PUBLIC_ADMIN_URL em prod).
const ADMIN_URL =
  process.env.NEXT_PUBLIC_ADMIN_URL ??
  (process.env.NODE_ENV === "production"
    ? "https://airsoftamericana-admin.vercel.app"
    : "http://localhost:3001");

// Gate utilitário (só redireciona): metadata própria e fora do índice,
// como /auth/callback — nunca página pública indexável.
export const metadata: Metadata = {
  title: "Admin",
  description: "Acesso ao painel administrativo da Airsoft Americana.",
  alternates: { canonical: "/admin" },
  robots: { index: false, follow: false },
};

export default function AdminGatePage() {
  redirect(`${ADMIN_URL}/login`);
}
