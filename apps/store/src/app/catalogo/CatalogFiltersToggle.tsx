// language: TSX, file: apps/store/src/app/catalogo/CatalogFiltersToggle.tsx, target: Next.js App Router
// Alternância dos filtros no celular: no desktop o botão some (CSS) e os
// grupos ficam sempre visíveis; no mobile os grupos recolhem e o botão
// mostra quantos filtros estão ativos.
"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";

export function CatalogFiltersToggle({
  activeCount,
  children,
}: {
  activeCount: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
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
      <div id="catalog-filters-groups" className={`catalog-filters__groups${open ? " is-open" : ""}`}>
        {children}
      </div>
    </>
  );
}
