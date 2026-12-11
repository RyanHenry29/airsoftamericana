// language: TSX, file: apps/store/src/app/conta/pedidos/page.tsx, target: Next.js App Router
// Meus pedidos — mesmo casco das demais páginas da loja (header, shell, rodapé).
import Link from "next/link";
import type { Metadata } from "next";
import { Header } from "../../components/Header";
import { SiteFooter } from "../../components/SiteFooter";
import { loadHome } from "../../lib/store";
import { PedidosArea } from "../PedidosArea";

export const dynamic = "force-dynamic";

// Área logada sob /conta: noindex próprio, como em conta/page.tsx e robots.ts
// (o robots.txt só bloqueia /admin e /api — bloquear aqui esconderia a diretiva).
export const metadata: Metadata = {
  title: "Meus pedidos",
  description: "Histórico de pedidos da Airsoft Americana: status, valores e rastreio de cada compra.",
  alternates: { canonical: "/conta/pedidos" },
  robots: { index: false, follow: false },
};

export default async function ContaPedidosPage() {
  const home = await loadHome();

  return (
    <main id="conteudo" className="page-shell">
      <Header />

      <div className="conta-page">
        <nav className="conta-crumbs" aria-label="Trilha de navegação">
          <Link href="/">Início</Link>
          <span aria-hidden="true">/</span>
          <Link href="/conta">Minha conta</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Meus pedidos</span>
        </nav>

        <PedidosArea />
      </div>

      <SiteFooter settings={home.settings} />
    </main>
  );
}
