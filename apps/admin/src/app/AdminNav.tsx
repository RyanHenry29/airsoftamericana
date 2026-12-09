"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ComponentType } from "react";
import {
  Boxes,
  ChartColumn,
  CreditCard,
  FolderTree,
  Home,
  Images,
  LayoutTemplate,
  MessageCircle,
  Moon,
  Package,
  PackagePlus,
  ScrollText,
  ShieldCheck,
  ShoppingBag,
  Sun,
  Store,
  Tags,
  TicketPercent,
  TriangleAlert,
  Users,
  type LucideProps,
} from "lucide-react";
import { API_URL, adminJson, clearCsrfToken } from "../lib/api";

type Icon = ComponentType<LucideProps>;

type NavItem = {
  href: string;
  label: string;
  icon: Icon;
  exact?: boolean;
  auditOnly?: boolean;
};

type NavGroup = {
  label?: string;
  items: NavItem[];
};

/**
 * Menu organizado pela tarefa do dia a dia de quem opera a loja — palavra
 * simples, letra normal, agrupado pelo que se faz junto. Rotas técnicas
 * antigas (importar CSV, assistente de IA) saíram do menu: são botões dentro
 * de Produtos, onde o trabalho acontece.
 */
const GROUPS: NavGroup[] = [
  {
    items: [{ href: "/dashboard", label: "Início", icon: Home, exact: true }],
  },
  {
    items: [
      { href: "/orders", label: "Pedidos", icon: ShoppingBag },
    ],
  },
  {
    label: "Produtos",
    items: [
      { href: "/products", label: "Lista de produtos", icon: Package, exact: true },
      { href: "/products/new", label: "Cadastrar produto", icon: PackagePlus },
      { href: "/inventory", label: "Estoque", icon: Boxes },
      { href: "/categories", label: "Categorias", icon: FolderTree },
      { href: "/brands", label: "Marcas", icon: Tags },
    ],
  },
  {
    label: "Vendas e promoções",
    items: [
      { href: "/cupons", label: "Cupons de desconto", icon: TicketPercent },
      { href: "/reports", label: "Relatórios", icon: ChartColumn },
    ],
  },
  {
    label: "Aparência da loja",
    items: [
      { href: "/banners", label: "Banners da home", icon: Images },
      { href: "/homepage-sections", label: "Destaques da home", icon: LayoutTemplate },
    ],
  },
  {
    items: [{ href: "/customers", label: "Clientes", icon: Users }],
  },
  {
    label: "Financeiro",
    items: [
      { href: "/gateways", label: "Pagamentos recebidos", icon: CreditCard },
      { href: "/chargebacks", label: "Problemas com pagamento", icon: TriangleAlert },
    ],
  },
  {
    label: "Configurações",
    items: [
      { href: "/settings", label: "Dados da loja", icon: Store },
      { href: "/users", label: "Usuários e permissões", icon: Users },
      { href: "/fraud", label: "Segurança", icon: ShieldCheck },
      { href: "/auditoria", label: "O que mudou e por quê", icon: ScrollText, auditOnly: true },
    ],
  },
];

const ORDER_STEPS: Array<{ status: string; label: string }> = [
  { status: "aguardando_pagamento", label: "Novos" },
  { status: "pagamento_aprovado", label: "Pagos" },
  { status: "separacao", label: "Em separação" },
  { status: "enviado", label: "Enviados" },
  { status: "entregue", label: "Entregues" },
  { status: "cancelado", label: "Cancelados" },
];

/** Papéis com leitura de auditoria na matriz da API (módulo audit:read). */
const AUDIT_ROLES = new Set(["superadmin", "gerente", "financeiro", "somente-leitura"]);

export function AdminNav() {
  const router = useRouter();
  const pathname = usePathname();
  const [statusParam, setStatusParam] = useState<string | null>(null);
  useEffect(() => {
    // pathname não muda entre /orders e /orders?status=... — ouvir também
    // popstate e reler a query a cada navegação mantém o destaque da
    // sidebar igual ao filtro aplicado na lista.
    const sync = () => setStatusParam(new URLSearchParams(window.location.search).get("status"));
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [pathname]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [role, setRole] = useState<string | null>(null);
  // Ajuda do PAINEL = programador (11 91944-3132), com mensagem pronta.
  // É intencionalmente DIFERENTE do WhatsApp público da loja
  // (55 19 98450-4992), que fica em Admin → Dados da loja (/settings)
  // e aparece para o cliente no rodapé, no atendimento e nos guias.
  const whatsappHref: string | null =
    "https://wa.me/5511919443132?text=" +
    encodeURIComponent("Olá, preciso de ajuda com o painel da Airsoft Americana.");

  useEffect(() => {
    let cancelled = false;
    adminJson<{ user?: { role?: string } | null }>("/api/admin/me")
      .then((j) => {
        if (!cancelled) setRole(j?.user?.role ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const [light, setLight] = useState(false);
  useEffect(() => {
    setLight(document.documentElement.dataset.theme === "light");
  }, []);
  function toggleTheme() {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    setLight(next === "light");
    try {
      localStorage.setItem("aa-theme", next);
    } catch {
      // sem armazenamento: o tema vale só nesta sessão
    }
  }

  async function logout() {
    setBusy(true);
    try {
      await fetch(`${API_URL}/api/auth/admin-logout`, { method: "POST", credentials: "include" });
    } catch {
      // segue para login mesmo sem resposta
    } finally {
      clearCsrfToken();
      setBusy(false);
      setOpen(false);
      router.replace("/login");
      router.refresh();
    }
  }

  const isActive = (item: NavItem) =>
    item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);

  const visibleGroups = GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => !i.auditOnly || (role != null && AUDIT_ROLES.has(role))),
  })).filter((g) => g.items.length > 0);

  return (
    <>
      <button
        type="button"
        className="admin-menu-toggle"
        aria-expanded={open}
        aria-label="Menu de navegacao"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="admin-menu-icon">{open ? "✕" : "☰"}</span>
      </button>

      <nav className={`admin-nav ${open ? "is-open" : ""}`} aria-label="Menu do painel">
        {visibleGroups.map((group, gi) => (
          <div className="admin-nav__group" key={group.label ?? `top-${gi}`}>
            {group.label ? <p className="admin-nav__group-label">{group.label}</p> : null}
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = isActive(item) && !(item.href === "/orders" && statusParam);
              return (
                <div key={item.href}>
                  <Link
                    href={item.href}
                    className={active ? "is-active" : undefined}
                    aria-current={active ? "page" : undefined}
                    onClick={() => { if (item.href === "/orders") setStatusParam(null); setOpen(false); }}
                  >
                    <Icon size={18} strokeWidth={2} aria-hidden />
                    <span>{item.label}</span>
                  </Link>
                  {item.href === "/orders" ? (
                    <div className="admin-nav__substeps">
                      {ORDER_STEPS.map((s) => {
                        const subActive = pathname === "/orders" && statusParam === s.status;
                        return (
                          <Link
                            key={s.status}
                            href={`/orders?status=${s.status}`}
                            className={`admin-nav__sub${subActive ? " is-active" : ""}`}
                            aria-current={subActive ? "page" : undefined}
                            onClick={() => { setStatusParam(s.status); setOpen(false); }}
                          >
                            {s.label}
                          </Link>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ))}
        <button type="button" onClick={logout} disabled={busy} className="admin-nav__logout">
          {busy ? "Saindo..." : "Sair do painel"}
        </button>
        <button
          type="button"
          onClick={toggleTheme}
          className="admin-nav__logout admin-nav__theme"
          aria-label={light ? "Mudar para o tema escuro" : "Mudar para o tema claro"}
        >
          {light ? <Moon size={18} strokeWidth={2} aria-hidden /> : <Sun size={18} strokeWidth={2} aria-hidden />}
          <span>{light ? "Tema escuro" : "Tema claro"}</span>
        </button>
      </nav>

      {whatsappHref ? (
        <a
          className="admin-help-fab"
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          title="Ajuda do painel — falar com o programador no WhatsApp"
          aria-label="Ajuda do painel: falar com o programador no WhatsApp"
        >
          <MessageCircle size={20} strokeWidth={2} aria-hidden />
          <span>Ajuda</span>
        </a>
      ) : null}
    </>
  );
}
