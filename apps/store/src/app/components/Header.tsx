// language: TSX, file: apps/store/src/app/components/Header.tsx, target: Next.js App Router
// Cabeçalho comercial: barra de condições, busca com sugestão e ícones de conta/carrinho.
"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Menu, Search, ShoppingCart, User, X } from "lucide-react";
import dynamic from "next/dynamic";
import { API_URL, fetchWithTimeout, formatBRL, type StoreCategoryNode, type StoreSuggestion } from "../lib/store";
import { ThemeToggle } from "./ThemeToggle";

// As categorias só existem após o fetch no cliente (SSR renderiza vazio):
// a faixa carrega fora do JS inicial sem mudar o HTML nem o visual.
const DeptStrip = dynamic(() => import("./DeptStrip").then((m) => m.DeptStrip), { ssr: false });

export function Header() {
  const router = useRouter();
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  const [compact, setCompact] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [topbarVisible, setTopbarVisible] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [q, setQ] = useState("");
  const [suggestions, setSuggestions] = useState<StoreSuggestion | null>(null);
  const [count, setCount] = useState(0);
  const [customer, setCustomer] = useState<{ name: string; email: string } | null>(null);
  const [place, setPlace] = useState<string | null>(null);
  const [benefits, setBenefits] = useState("Entrega para todo o Brasil");
  const [categories, setCategories] = useState<StoreCategoryNode[]>([]);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const searchToggleRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLElement | null>(null);
  const burgerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 8);
      // Modo compacto: a linha de busca recolhe depois que o usuário desce.
      // Sem isso o header fixo ocupa ~18% da tela do celular o tempo todo.
      setCompact(window.scrollY > 160);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // A busca só vive em painel sobreposto no modo compacto; fora dele, o campo
  // volta ao fluxo normal e o painel fecha sozinho.
  useEffect(() => {
    if (!compact) setSearchOpen(false);
  }, [compact]);

  useEffect(() => {
    if (!searchOpen) return;
    boxRef.current?.querySelector<HTMLInputElement>(".header-search__input")?.focus();
  }, [searchOpen]);

  // Navegou? Busca e gaveta não seguem para a próxima rota (inclui voltar).
  useEffect(() => {
    setSearchOpen(false);
    setMenuOpen(false);
  }, [pathname]);

  // Gaveta mobile: ESC fecha, foco entra no primeiro controle e volta ao
  // botão, Tab fica preso dentro do menu e o fundo não rola.
  useEffect(() => {
    if (!menuOpen) return;
    const node = menuRef.current;
    const focusables = () =>
      node?.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), summary") ?? [];
    focusables()[0]?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        burgerRef.current?.focus();
        return;
      }
      if (e.key !== "Tab") return;
      const items = Array.from(focusables());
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
    };
  }, [menuOpen]);

  // Topbar: some ao rolar para fora do hero; volta só quando o hero reaparece.
  useEffect(() => {
    const hero = document.querySelector<HTMLElement>(".hero, .hero-carousel, .inst-hero, .auth-hero");
    if (!hero) {
      const onTop = () => setTopbarVisible(window.scrollY < 60);
      onTop();
      window.addEventListener("scroll", onTop, { passive: true });
      return () => window.removeEventListener("scroll", onTop);
    }
    const io = new IntersectionObserver(
      (entries) => setTopbarVisible(Boolean(entries[0]?.isIntersecting)),
      { threshold: 0.08 }
    );
    io.observe(hero);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    async function load() {
      try {
        const res = await fetchWithTimeout(`${API_URL}/api/cart`, {
          credentials: "include",
        });
        const json = (await res.json().catch(() => ({}))) as { items?: { quantity: number }[] };
        setCount((json.items ?? []).reduce((a, i) => a + i.quantity, 0));
      } catch {
        /* offline */
      }
      try {
        const me = await fetchWithTimeout(`${API_URL}/api/auth/me`, {
          credentials: "include",
        });
        if (me.ok) {
          const json = (await me.json()) as { customer?: { name: string; email: string } };
          setCustomer(json.customer ?? null);
        } else {
          setCustomer(null);
        }
      } catch {
        setCustomer(null);
      }
    }
    load();

    // O carrinho e a sessão podem mudar em outra tela. Recarrega ao voltar para esta aba.
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  // Loja física + faixa de benefícios da topbar: tudo das configurações do backend.
  useEffect(() => {
    let alive = true;
    fetchWithTimeout(`${API_URL}/api/store/settings`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const s = json as {
          address?: { city?: string; state?: string };
          pix_discount_percent?: number;
          installments?: number;
          installment_interest_free?: boolean;
          free_shipping_from_cents?: number;
        } | null;
        if (!alive || !s) return;
        if (s.address?.city) {
          setPlace(`Loja física · ${s.address.city}${s.address.state ? `/${s.address.state}` : ""}`);
        }
        const parts: string[] = ["Entrega para todo o Brasil"];
        if ((s.free_shipping_from_cents ?? 0) > 0) {
          parts.push(`Frete grátis acima de ${formatBRL(s.free_shipping_from_cents!)}`);
        }
        if ((s.pix_discount_percent ?? 0) > 0) {
          parts.push(`${s.pix_discount_percent}% OFF no PIX`);
        }
        if ((s.installments ?? 1) > 1) {
          parts.push(`até ${s.installments}x${s.installment_interest_free ? " sem juros" : ""}`);
        }
        setBenefits(parts.join(" · "));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Árvore de categorias da barra: dados reais de /api/store/categories.
  useEffect(() => {
    let alive = true;
    fetchWithTimeout(`${API_URL}/api/store/categories`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (alive && Array.isArray(json) && json.length > 0) {
          // Raízes internas fora da navegação pública: "Sem categoria" é
          // triagem de importação e demo-* é semente local. Os produtos
          // continuam acháveis no catálogo completo.
          const visible = (json as StoreCategoryNode[]).filter(
            (c) => c.slug !== "sem-categoria" && !c.slug.startsWith("demo-"),
          );
          setCategories(visible);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Sugestões de busca: debounce de 220 ms contra a API. Um guard de requisição
  // impede que uma resposta antiga sobrescreva a digitada depois (o fetch
  // com timeout cria o próprio AbortController, então não aceita um signal
  // externo — o guard é o que mantém a ordem).
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setSuggestions(null);
      return;
    }
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const res = await fetchWithTimeout(
          `${API_URL}/api/store/search/suggestions?q=${encodeURIComponent(term)}`,
        );
        if (!current) return;
        if (res.ok) setSuggestions((await res.json()) as StoreSuggestion);
      } catch {
        if (current) setSuggestions(null);
      }
    }, 220);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [q]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setSuggestions(null);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const term = q.trim();
    if (!term) return;
    setSuggestions(null);
    setSearchOpen(false);
    router.push(`/busca?q=${encodeURIComponent(term)}`);
  }

  // Teclado na busca: Escape fecha em estágios (sugestões → painel compacto)
  // sempre devolvendo o foco a um elemento vivo; ↑/↓ ciclam entre o campo e
  // os links de sugestão. Sem estado novo: o DOM é a fonte da lista atual.
  function onSearchKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      if (suggestions) {
        e.preventDefault();
        setSuggestions(null);
        inputRef.current?.focus();
        return;
      }
      if (searchOpen) {
        setSearchOpen(false);
        searchToggleRef.current?.focus();
      }
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    if (!suggestions) return;
    const target = e.target as HTMLElement;
    if (target !== inputRef.current && !target.closest(".suggest")) return;
    const items = Array.from(
      boxRef.current?.querySelectorAll<HTMLElement>(".suggest a[href]") ?? [],
    );
    if (!items.length) return;
    e.preventDefault();
    const idx = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") {
      if (idx === -1) items[0]?.focus();
      else if (idx + 1 < items.length) items[idx + 1]?.focus();
      else inputRef.current?.focus();
    } else {
      if (idx === -1) items[items.length - 1]?.focus();
      else if (idx > 0) items[idx - 1]?.focus();
      else inputRef.current?.focus();
    }
  }

  return (
    <header
      data-site-header
      className={`site-header ${scrolled ? "is-scrolled" : ""} ${topbarVisible ? "" : "is-topbar-hidden"}${compact ? " is-compact" : ""}`}
    >
      {searchOpen && (
        <div
          className="site-search-backdrop"
          aria-hidden="true"
          onClick={() => setSearchOpen(false)}
        />
      )}
      {/* Topbar: promessa à esquerda, atalhos à direita (mesma leitura da referência). */}
      <div className="header-topbar" aria-hidden={!topbarVisible} inert={!topbarVisible ? true : undefined}>
        <div className="header-topbar__inner">
          <span className="header-topbar__item">
            <span className="dot-live" aria-hidden /> {benefits}
          </span>
          <span className="header-topbar__spacer" />
          <span className="header-topbar__group header-topbar__group--info">
            <Link href="/rastreamento" className="header-topbar__link">
              Rastrear pedido
            </Link>
            {place && (
              <Link href="/institucional" className="header-topbar__link">
                {place}
              </Link>
            )}
            <Link href="/atendimento" className="header-topbar__link">
              Atendimento
            </Link>
          </span>
        </div>
      </div>

      <div className="header-main">
        <Link href="/" className="brand" aria-label="Airsoft Americana — página inicial">
          <Image
            src="/emblema.png"
            alt=""
            width={537}
            height={512}
            className="brand__logo"
            priority
            quality={75}
            sizes="(max-width: 640px) 52px, 68px"
          />
          <span className="brand__text">
            <span className="brand__name">
              AIRSOFT <span className="brand__accent">AMERICANA</span>
            </span>
            <span className="brand__tag">Equipamentos e acessórios</span>
          </span>
        </Link>

        <div
          className={`header-search${searchOpen ? " is-open" : ""}`}
          id="site-search"
          ref={boxRef}
          aria-hidden={compact && !searchOpen ? true : undefined}
          inert={compact && !searchOpen ? true : undefined}
          onKeyDown={onSearchKeyDown}
        >
          <form onSubmit={submit} role="search" aria-label="Buscar produtos no site">
            <Search size={18} className="header-search__icon" />
            <input
              ref={inputRef}
              type="search"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Busque por rifle AEG, colete, red dot…"
              aria-label="Buscar produtos"
              className="header-search__input"
            />
            <button type="submit" className="header-search__go">
              Buscar
            </button>
          </form>

          {suggestions && (
            <div className="suggest" aria-label="Sugestões de busca">
              {suggestions.products.length > 0 && (
                <div className="suggest__group">
                  <span className="suggest__title">Produtos</span>
                  {suggestions.products.map((p) => (
                    <Link
                      key={p.id}
                      href={`/${p.slug}`}
                      className="suggest__row"
                      onClick={() => setSuggestions(null)}
                    >
                      {p.imageUrl ? (
                        <Image src={p.imageUrl} alt="" width={40} height={40} className="suggest__thumb" />
                      ) : (
                        <span className="suggest__thumb suggest__thumb--empty" />
                      )}
                      <span className="suggest__label">{p.name}</span>
                    </Link>
                  ))}
                </div>
              )}
              {suggestions.categories.length > 0 && (
                <div className="suggest__group">
                  <span className="suggest__title">Categorias</span>
                  <div className="suggest__chips">
                    {suggestions.categories.map((c) => (
                      <Link
                        key={c.id}
                        href={`/catalogo?categoria=${c.slug}`}
                        className="suggest__chip"
                        prefetch={false}
                        onClick={() => setSuggestions(null)}
                      >
                        {c.name}
                      </Link>
                    ))}
                  </div>
                </div>
              )}
              {suggestions.brands.length > 0 && (
                <div className="suggest__group">
                  <span className="suggest__title">Marcas</span>
                  <div className="suggest__chips">
                    {suggestions.brands.map((b) => (
                      <Link
                        key={b.id}
                        href={`/marca/${b.slug}`}
                        className="suggest__chip"
                        prefetch={false}
                        onClick={() => setSuggestions(null)}
                      >
                        {b.name}
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {compact && (
          <button
            ref={searchToggleRef}
            type="button"
            className="header-search-toggle"
            aria-label={searchOpen ? "Fechar busca" : "Abrir busca"}
            aria-expanded={searchOpen}
            aria-controls="site-search"
            onClick={() => setSearchOpen((v) => !v)}
          >
            {searchOpen ? <X size={20} aria-hidden="true" /> : <Search size={20} aria-hidden="true" />}
          </button>
        )}

        <nav className="header-actions" aria-label="Conta, tema e carrinho">
          <ThemeToggle />
          {customer ? (
            <Link href="/conta" className="header-action header-action--account">
              <User size={20} aria-hidden="true" />
              <span className="header-action__label">{customer.name.split(" ")[0]}</span>
            </Link>
          ) : (
            <Link href="/entrar" className="header-action header-action--account">
              <User size={20} aria-hidden="true" />
              <span className="header-action__label">Entrar</span>
            </Link>
          )}
          <Link
            href="/cart"
            className="header-action"
            aria-label={count > 0 ? `Carrinho, ${count} ${count === 1 ? "item" : "itens"}` : "Carrinho"}
          >
            <span className="header-action__cart">
              <ShoppingCart size={20} aria-hidden="true" />
              {count > 0 && <span className="cart-badge">{count}</span>}
            </span>
            <span className="header-action__label">Carrinho</span>
          </Link>
        </nav>

        <button
          ref={burgerRef}
          type="button"
          className="header-burger"
          aria-expanded={menuOpen}
          aria-controls="header-mobile-menu"
          aria-label={menuOpen ? "Fechar menu" : "Abrir menu"}
          onClick={() => setMenuOpen((v) => !v)}
        >
          {menuOpen ? <X size={24} aria-hidden="true" /> : <Menu size={24} aria-hidden="true" />}
        </button>
      </div>

      <DeptStrip categories={categories} />

      {menuOpen && (
        <nav id="header-mobile-menu" ref={menuRef} className="header-mobile" aria-label="Menu principal">
          {categories.length > 0 && (
            <div className="header-mobile__group">
              <span className="header-mobile__label">Categorias</span>
              {categories.map((c) => (
                <div key={c.id} className="header-mobile__cat">
                  {c.children?.length ? (
                    <>
                      <Link
                        href={`/catalogo?categoria=${c.slug}`}
                        prefetch={false}
                        className="header-mobile__sublink"
                        onClick={() => setMenuOpen(false)}
                      >
                        Ver tudo em {c.name}
                      </Link>
                      <details className="header-mobile__details">
                        <summary>{c.name}</summary>
                        {c.children.map((child) => (
                          <div key={child.id}>
                            <Link
                              href={`/catalogo?categoria=${child.slug}`}
                              prefetch={false}
                              className="header-mobile__sublink header-mobile__sublink--group"
                              onClick={() => setMenuOpen(false)}
                            >
                              {child.name}
                            </Link>
                            {(child.children ?? []).map((grand) => (
                              <Link
                                key={grand.id}
                                href={`/catalogo?categoria=${grand.slug}`}
                                prefetch={false}
                                className="header-mobile__sublink header-mobile__sublink--deep"
                                onClick={() => setMenuOpen(false)}
                              >
                                {grand.name}
                              </Link>
                            ))}
                          </div>
                        ))}
                      </details>
                    </>
                  ) : (
                    <Link
                      href={`/catalogo?categoria=${c.slug}`}
                      prefetch={false}
                      onClick={() => setMenuOpen(false)}
                    >
                      {c.name}
                    </Link>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="header-mobile__group">
            <span className="header-mobile__label">A loja</span>
            <Link href="/catalogo" onClick={() => setMenuOpen(false)}>
              Catálogo completo
            </Link>
            <Link href="/guia" onClick={() => setMenuOpen(false)}>
              Guias
            </Link>
            <Link href="/blog" onClick={() => setMenuOpen(false)}>
              Blog
            </Link>
            <Link href="/por-que-comprar" onClick={() => setMenuOpen(false)}>
              Por que comprar aqui
            </Link>
            <Link href="/conta" onClick={() => setMenuOpen(false)}>
              Minha conta
            </Link>
            <Link href="/rastreamento" onClick={() => setMenuOpen(false)}>
              Rastrear pedido
            </Link>
            <Link href="/atendimento" onClick={() => setMenuOpen(false)}>
              Atendimento
            </Link>
            <Link href="/institucional" onClick={() => setMenuOpen(false)}>
              Loja física
            </Link>
            <Link href="/cart" onClick={() => setMenuOpen(false)}>
              Carrinho
            </Link>
            <ThemeToggle withLabel />
          </div>
        </nav>
      )}
    </header>
  );
}
