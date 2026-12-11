import Image from "next/image";
import Link from "next/link";
import { AdminNav } from "../AdminNav";
import { AdminSearch } from "../AdminSearch";

/**
 * Shell do painel autenticado: sidebar + conteúdo.
 *
 * Aplicado apenas às rotas de `(panel)`. O acesso real é garantido no
 * servidor (proxy.ts valida a sessão com a API antes de servir qualquer
 * página deste grupo) e reforçado em cada chamada de dados pela API
 * (authMiddleware + adminGuard). Ocultar a sidebar seria só cosmético.
 */
export default function PanelLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="admin-shell">
      <aside className="admin-side">
        <Link href="/dashboard" className="flex items-center gap-2.5">
          <Image
            src="/logo.png"
            alt="Airsoft Americana"
            width={40}
            height={40}
            className="h-10 w-10 object-contain"
          />
          <span className="admin-brand">
            AIRSOFT <span className="text-[#8bcf16]">AMERICANA</span>
          </span>
        </Link>
        <p className="admin-side-sub">Painel de uso interno</p>
        <AdminNav />
        <p className="admin-side-foot">
          Painel interno da loja. Toda alteração fica registrada em “O que mudou e por quê”.
        </p>
      </aside>
      <div className="admin-main">
        <AdminSearch />
        {children}
        <footer className="admin-main-foot">
          Airsoft Americana · Painel interno — toda alteração fica registrada em “O que mudou e por quê”.
        </footer>
      </div>
    </div>
  );
}
