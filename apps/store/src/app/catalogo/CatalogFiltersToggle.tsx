// language: TSX, file: apps/store/src/app/catalogo/CatalogFiltersToggle.tsx, target: Next.js App Router
// Alternância dos filtros no celular: no desktop o botão some (CSS) e os
// grupos ficam sempre visíveis; no mobile os grupos recolhem e o botão
// mostra quantos filtros estão ativos.
"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, SlidersHorizontal, X } from "lucide-react";

export function CatalogFiltersToggle({
  activeCount,
  children,
}: {
  activeCount: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  // Fechar (X ou Escape) devolve o foco ao botão FILTROS, que continua montado.
  function closePanel() {
    setOpen(false);
    toggleRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") closePanel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        ref={toggleRef}
        type="button"
        className="filters__toggle"
        aria-expanded={open}
        aria-controls="catalog-filters-groups"
        onClick={() => setOpen((v) => !v)}
      >
        <SlidersHorizontal size={16} aria-hidden="true" />
        Filtros
        {activeCount > 0 ? <span className="filters__toggle-count">{activeCount}</span> : null}
        <ChevronDown
          size={16}
          className={`filters__toggle-chev${open ? " is-open" : ""}`}
          aria-hidden="true"
        />
      </button>
      {open && (
        <button
          type="button"
          className="filters__close"
          aria-label="Fechar filtros"
          aria-controls="catalog-filters-groups"
          onClick={closePanel}
        >
          <X size={20} aria-hidden="true" />
        </button>
      )}
      <div id="catalog-filters-groups" className={`catalog-filters__groups${open ? " is-open" : ""}`}>
        {children}
      </div>
    </>
  );
}
