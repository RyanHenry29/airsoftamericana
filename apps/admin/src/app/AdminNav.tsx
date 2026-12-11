"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import {
  Bell,
  Boxes,
  Home,
  Menu,
  MessageCircle,
  Moon,
  Package,
  ShoppingBag,
  Sun,
  X,
} from "lucide-react";
import { API_URL, adminJson, clearCsrfToken } from "../lib/api";
import { ADMIN_GROUPS, AUDIT_ROLES, ORDER_STEPS, type AdminNavItem } from "../lib/admin-resources";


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
  const navRef = useRef<HTMLElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const maisRef = useRef<HTMLButtonElement | null>(null);
  // Quem abriu a gaveta (hambúrguer ou "Mais") recebe o foco de volta ao
  // fechar por ESC/backdrop; a origem só vale para a abertura corrente.
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const openedByKeyboardRef = useRef(false);
  const openerPointerTypeRef = useRef<string | null>(null);

  function closeMenuAndRestoreFocus() {
    setOpen(false);
    (openerRef.current ?? toggleRef.current)?.focus();
  }

  function noteOpenerPointer(e: PointerEvent<HTMLButtonElement>) {
    openerPointerTypeRef.current = e.pointerType;
  }

  function toggleMenu(opener: HTMLButtonElement, e: MouseEvent<HTMLButtonElement>) {
    if (!open) {
      openerRef.current = opener;
      // Clique de teclado (Enter/Espaço) tem detail 0 e não passa por
      // pointerdown; mouse/toque/caneta definem pointerType antes do clique.
      const pointerType = openerPointerTypeRef.current;
      openedByKeyboardRef.current = e.detail === 0 && (pointerType === null || pointerType === "");
    }
    openerPointerTypeRef.current = null;
    setOpen((v) => !v);
  }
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

  // Contadores vivos da sidebar: vêm do mesmo resumo do Dashboard
  // (pedidos que precisam de ação, ruptura de estoque, chargebacks a vencer).
  const [counts, setCounts] = useState<{ orders: number; stock: number; chargebacks: number; steps: Record<string, number>; notifications: number }>({
    orders: 0,
    stock: 0,
    chargebacks: 0,
    steps: {},
    notifications: 0,
  });
  useEffect(() => {
    let cancelled = false;
    // O mesmo payload já é lido pelo Dashboard; buscar de novo a cada
    // navegação era desperdício. Atualiza na abertura e ao voltar para a aba.
    async function load() {
      try {
        const j = await adminJson<{
          action?: { pendingPayment?: number; awaitingSeparation?: number; separating?: number; chargebacksDueSoon?: number };
          stock?: { outOfStockVariants?: number };
        }>("/api/admin/dashboard");
        if (cancelled || !j) return;
        setCounts((prev) => ({
          ...prev,
          orders: (j.action?.pendingPayment ?? 0) + (j.action?.awaitingSeparation ?? 0),
          stock: j.stock?.outOfStockVariants ?? 0,
          chargebacks: j.action?.chargebacksDueSoon ?? 0,
          steps: {
            aguardando_pagamento: j.action?.pendingPayment ?? 0,
            pagamento_aprovado: j.action?.awaitingSeparation ?? 0,
            separacao: j.action?.separating ?? 0,
          },
        }));
      } catch {
        /* contadores são auxiliares: nunca bloqueiam a navegação */
      }
      // Carrega contagem de notificações não lidas
      try {
        const n = await adminJson<{ count: number }>("/api/admin/notifications/unread-count");
        if (!cancelled) setCounts((prev) => ({ ...prev, notifications: n?.count ?? 0 }));
      } catch {
        // ignore
      }
    }
    void load();
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  // Gaveta mobile: ESC fecha devolvendo o foco a quem abriu, foco entra no
  // primeiro link só na abertura por teclado, Tab fica preso dentro do menu
  // e a página de trás não rola.
  useEffect(() => {
    if (!open) return;
    const node = navRef.current;
    // O backdrop fica fora do <nav>, mas o filtro por data attribute é a
    // garantia explícita de ele nunca entrar no ciclo do trap.
    const focusables = () =>
      Array.from(node?.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), summary") ?? []).filter(
        (el) => !el.hasAttribute("data-nav-backdrop"),
      );
    const openedByKeyboard = openedByKeyboardRef.current;
    openedByKeyboardRef.current = false;
    if (openedByKeyboard) focusables()[0]?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Girar para >820px com a gaveta aberta: os botões que fecham somem no
    // desktop, então fecha aqui — o cleanup restaura overflow/trap.
    const desktop = window.matchMedia("(min-width: 821px)");
    const onBreakpoint = (e: MediaQueryListEvent) => {
      if (e.matches) setOpen(false);
    };
    desktop.addEventListener("change", onBreakpoint);
    if (desktop.matches) setOpen(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeMenuAndRestoreFocus();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      desktop.removeEventListener("change", onBreakpoint);
    };
  }, [open]);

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

  const isActive = (item: AdminNavItem) =>
    item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);

  const visibleGroups = ADMIN_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => !i.auditOnly || (role != null && AUDIT_ROLES.has(role))),
  })).filter((g) => g.items.length > 0);

  return (
    <>
      <button
        ref={toggleRef}
        type="button"
        className="admin-menu-toggle"
        aria-expanded={open}
        aria-controls="admin-nav"
        aria-label="Menu de navegação"
        onPointerDown={noteOpenerPointer}
        onClick={(e) => toggleMenu(e.currentTarget, e)}
      >
        <span className="admin-menu-icon" aria-hidden="true">{open ? <X size={22} /> : <Menu size={22} />}</span>
      </button>

      {/* Backdrop atrás do nav: dentro de .admin-side (contexto z-30 no
          globals.css), z-40 cobre o conteúdo e o nav aberto (z-50) fica acima. */}
      {open ? (
        <button
          type="button"
          data-nav-backdrop=""
          aria-label="Fechar menu"
          onClick={closeMenuAndRestoreFocus}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 40,
            background: "rgb(0 0 0 / 0.55)",
            border: 0,
            padding: 0,
            cursor: "pointer",
          }}
        />
      ) : null}

      <nav
        id="admin-nav"
        ref={navRef}
        className={`admin-nav ${open ? "is-open" : ""}`}
        aria-label="Menu do painel"
        style={open ? { position: "relative", zIndex: 50 } : undefined}
      >
        {visibleGroups.map((group, gi) => (
          <div className="admin-nav__group" key={group.label ?? `top-${gi}`}>
            {group.label ? <p className="admin-nav__group-label">{group.label}</p> : null}
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = isActive(item) && !(item.href === "/orders" && statusParam);
              const badge =
                item.href === "/orders" && counts.orders > 0
                  ? { n: counts.orders, tone: "", label: "pedidos precisando de ação" }
                  : item.href === "/inventory" && counts.stock > 0
                    ? { n: counts.stock, tone: " admin-nav__count--alert", label: "variantes sem estoque" }
                    : item.href === "/notifications" && counts.notifications > 0
                      ? { n: counts.notifications, tone: " admin-nav__count--new", label: "notificações não lidas" }
                      : item.href === "/chargebacks" && counts.chargebacks > 0
                      ? { n: counts.chargebacks, tone: " admin-nav__count--warn", label: "contestações vencendo" }
                      : null;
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
                    {badge ? (
                      <span className={`admin-nav__count${badge.tone}`} title={`${badge.n} ${badge.label}`} aria-label={`${badge.n} ${badge.label}`}>
                        {badge.n > 99 ? "99+" : badge.n}
                      </span>
                    ) : null}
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
                            {(counts.steps[s.status] ?? 0) > 0 ? (
                              <span className="admin-nav__subcount" aria-label={`${counts.steps[s.status]} pedidos neste passo`}>
                                {counts.steps[s.status]}
                              </span>
                            ) : null}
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

      <nav className="admin-mobilebar" aria-label="Atalhos rápidos">
        <Link href="/dashboard" className={pathname === "/dashboard" ? "is-active" : undefined} aria-current={pathname === "/dashboard" ? "page" : undefined} onClick={() => setOpen(false)}>
          <Home size={20} aria-hidden="true" /><span>Início</span>
        </Link>
        <Link href="/notifications" className={pathname === "/notifications" ? "is-active" : undefined} aria-current={pathname === "/notifications" ? "page" : undefined} aria-label={counts.notifications > 0 ? `Notificações — ${counts.notifications} não lidas` : undefined} onClick={() => setOpen(false)}>
          <Bell size={20} aria-hidden="true" /><span>Notificações</span>
          {counts.notifications > 0 ? <span className="admin-mobilebar__dot" aria-hidden="true" /> : null}
        </Link>
        <Link href="/orders" className={pathname === "/orders" ? "is-active" : undefined} aria-current={pathname === "/orders" ? "page" : undefined} aria-label={counts.orders > 0 ? `Pedidos — ${counts.orders} precisando de ação` : undefined} onClick={() => { setStatusParam(null); setOpen(false); }}>
          <ShoppingBag size={20} aria-hidden="true" /><span>Pedidos</span>
          {counts.orders > 0 ? <span className="admin-mobilebar__dot" aria-hidden="true" /> : null}
        </Link>
        <Link href="/products" className={pathname.startsWith("/products") ? "is-active" : undefined} aria-current={pathname.startsWith("/products") ? "page" : undefined} onClick={() => setOpen(false)}>
          <Package size={20} aria-hidden="true" /><span>Produtos</span>
        </Link>
        <Link href="/inventory" className={pathname.startsWith("/inventory") ? "is-active" : undefined} aria-current={pathname.startsWith("/inventory") ? "page" : undefined} onClick={() => setOpen(false)}>
          <Boxes size={20} aria-hidden="true" /><span>Estoque</span>
        </Link>
        <button
          ref={maisRef}
          type="button"
          onPointerDown={noteOpenerPointer}
          onClick={(e) => toggleMenu(e.currentTarget, e)}
          aria-controls="admin-nav"
          aria-expanded={open}
          aria-label={open ? "Fechar menu" : "Abrir menu completo"}
        >
          {open ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
          <span>{open ? "Fechar" : "Mais"}</span>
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
