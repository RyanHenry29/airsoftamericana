// language: TSX, file: apps/store/src/app/components/DeptStrip.tsx, target: Next.js App Router
// Barra de categorias + mega menu: item abre o painel no hover (100 ms de
// intenção, 200 ms de tolerância de saída) com chevron; links de conteúdo
// (Guias/Blog) e CTA final ficam sem painel e sem seta. Árvore real de
// /api/store/categories — tudo aponta para /catalogo?categoria=:slug.
"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { StoreCategoryNode } from "../lib/store";

const content = [
  { label: "Guias", href: "/guia" },
  { label: "Blog", href: "/blog" },
];

/** Sistemas de tiro conhecidos na taxonomia (nome da categoria → legenda curta). */
const SYSTEM_TAGS: Record<string, string> = {
  AEG: "Elétrico",
  HTA: "Rifles HTA",
  GBBR: "Gas Blowback",
  SPRING: "Mola",
  AEP: "Pistola elétrica",
  SNIPER: "Bolt-Action",
};

/**
 * A taxonomia gravada veio sem acentos ("Comunicacao", "Municao"). A exibição
 * corrige os nomes conhecidos — o slug e a busca continuam os mesmos.
 */
const DISPLAY_FIX: Record<string, string> = {
  comunicacao: "Comunicação",
  "optica e visada": "Óptica e Visada",
  municao: "Munição",
  "municao calibre .50": "Munição Calibre .50",
  "esferas de aco e chumbinho": "Esferas de Aço e Chumbinho",
  "caixa de municao": "Caixa de Munição",
  "acessorios para carabina de pressao": "Acessórios para Carabina de Pressão",
  "acessorios para airsoft": "Acessórios para Airsoft",
  "acessorios para magazine": "Acessórios para Magazine",
  "municoes e gas": "Munições e Gás",
  "pecas internas de tiro esportivo": "Peças Internas de Tiro Esportivo",
  "pecas internas magazines": "Peças Internas Magazines",
  "dispositivos taticos": "Dispositivos Táticos",
  "alca e massa de mira": "Alça e Massa de Mira",
  "tratamento e manutencao": "Tratamento e Manutenção",
  "municoes": "Munições",
};

function displayName(name: string): string {
  return DISPLAY_FIX[name.trim().toLowerCase()] ?? name;
}

function systemTag(name: string): string | null {
  const upper = name.toUpperCase();
  for (const key of Object.keys(SYSTEM_TAGS)) {
    if (upper.includes(key)) return SYSTEM_TAGS[key]!;
  }
  return null;
}

const OPEN_DELAY = 100;
const CLOSE_DELAY = 200;

export function DeptStrip({ categories = [] }: { categories?: StoreCategoryNode[] }) {
  const [open, setOpen] = useState<StoreCategoryNode | null>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function clearTimers() {
    if (openTimer.current) clearTimeout(openTimer.current);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    openTimer.current = null;
    closeTimer.current = null;
  }

  function scheduleOpen(cat: StoreCategoryNode) {
    clearTimers();
    openTimer.current = setTimeout(() => setOpen(cat), OPEN_DELAY);
  }

  function scheduleClose() {
    clearTimers();
    closeTimer.current = setTimeout(() => setOpen(null), CLOSE_DELAY);
  }

  function closeNow() {
    clearTimers();
    setOpen(null);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeNow();
    };
    window.addEventListener("scroll", closeNow, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", closeNow);
      window.removeEventListener("keydown", onKey);
      clearTimers();
    };
  }, []);

  if (categories.length === 0) return null;

  const panel = open;

  return (
    <>
      <nav className="dept-strip" aria-label="Categorias de produto">
        {categories.map((cat) => (
          <div
            key={cat.id}
            className="dept-strip__slot"
            onMouseEnter={() => scheduleOpen(cat)}
            onMouseLeave={scheduleClose}
            onFocus={() => scheduleOpen(cat)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) scheduleClose();
            }}
          >
            <Link
              href={`/catalogo?categoria=${cat.slug}`}
              className={`dept-strip__item ${panel?.id === cat.id ? "is-open" : ""}`}
              onClick={closeNow}
              aria-expanded={panel?.id === cat.id}
              prefetch={false}
            >
              {displayName(cat.name)}
              <ChevronDown size={13} strokeWidth={2.2} className="dept-strip__chev" aria-hidden="true" />
            </Link>
          </div>
        ))}

        {content.map((c) => (
          <Link key={c.href} href={c.href} className="dept-strip__item dept-strip__item--content">
            {c.label}
          </Link>
        ))}

        <Link href="/catalogo" className="dept-strip__item dept-strip__item--all">
          Todos os produtos
        </Link>
      </nav>

      {panel && (
        <div
          className="mega-panel"
          role="group"
          aria-label={panel.name}
          onMouseEnter={clearTimers}
          onMouseLeave={scheduleClose}
        >
          {(() => {
            const systems = (panel.children ?? [])
              .flatMap((child) => child.children ?? [])
              .filter((g) => systemTag(g.name));
            if (systems.length < 3) return null;
            return (
              <div className="mega-systems">
                <span className="mega-systems__label">Escolha pelo sistema de tiro</span>
                <div className="mega-systems__row">
                  {systems.map((s) => (
                    <Link key={s.id} href={`/catalogo?categoria=${s.slug}`} className="mega-system-chip" prefetch={false}>
                      <span className="mega-system-chip__name">{s.name}</span>
                      <span className="mega-system-chip__sub">{systemTag(s.name)}</span>
                    </Link>
                  ))}
                </div>
              </div>
            );
          })()}
          <div className="mega-grid">
            <div className="mega-cols">
              {panel.children?.map((child) => (
                <div key={child.id} className="mega-col">
                  <Link href={`/catalogo?categoria=${child.slug}`} className="mega-group-title" prefetch={false}>
                    {displayName(child.name)}
                  </Link>
                  <ul className="mega-links">
                    {child.children?.map((grand) => (
                      <li key={grand.id}>
                        <Link href={`/catalogo?categoria=${grand.slug}`} prefetch={false}>
                          {displayName(grand.name)}
                          {grand.ageRestricted && <span className="age18">18+</span>}
                        </Link>
                      </li>
                    ))}
                    {!child.children?.length && (
                      <li>
                        <Link href={`/catalogo?categoria=${child.slug}`} prefetch={false}>Ver todos</Link>
                      </li>
                    )}
                  </ul>
                </div>
              ))}
              {!panel.children?.length && (
                <div className="mega-col">
                  <ul className="mega-links">
                    <li>
                      <Link href={`/catalogo?categoria=${panel.slug}`} prefetch={false}>
                        Ver tudo em {panel.name}
                        {panel.ageRestricted && <span className="age18">18+</span>}
                      </Link>
                    </li>
                  </ul>
                </div>
              )}
            </div>

            <aside className="mega-highlight">
              {panel.imageUrl ? (
                <div className="mega-highlight__media">
                  <Image
                    src={panel.imageUrl}
                    alt={panel.name}
                    fill
                    sizes="320px"
                    className="mega-highlight__img"
                  />
                </div>
              ) : null}
              <div className="mega-highlight__body">
                <span className="mega-title">Categoria</span>
                <h4>{displayName(panel.name)}</h4>
                {panel.description && <p>{panel.description}</p>}
                <Link href={`/catalogo?categoria=${panel.slug}`} className="mega-all" prefetch={false}>
                  Ver tudo em {panel.name} →
                </Link>
              </div>
            </aside>
          </div>
        </div>
      )}
    </>
  );
}
