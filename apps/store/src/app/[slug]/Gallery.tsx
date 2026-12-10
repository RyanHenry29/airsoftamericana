// language: TSX, file: apps/store/src/app/[slug]/Gallery.tsx, target: Next.js App Router
// Galeria do produto: imagem principal + miniaturas, com zoom no hover.
"use client";

import Image from "next/image";
import { useState } from "react";
import type { StoreImage } from "../lib/store";

export function Gallery({ images, name }: { images: StoreImage[]; name: string }) {
  const [active, setActive] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [origin, setOrigin] = useState("50% 50%");
  const list = images.length > 0 ? images : [];
  const current = list[active] ?? list[0]!;

  // No celular não há hover: o toque precisa alternar o zoom sozinho. Antes o
  // tap disparava mouseenter (zoom on) + click (zoom off) e nada acontecia.
  const canHover = () =>
    typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches;

  function panTo(e: React.MouseEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100));
    const y = Math.min(100, Math.max(0, ((e.clientY - r.top) / r.height) * 100));
    setOrigin(`${x}% ${y}%`);
  }

  if (list.length === 0) {
    return (
      <div className="gallery gallery--empty">
        <span>{name.slice(0, 2).toUpperCase()}</span>
      </div>
    );
  }

  return (
    <div className="gallery">
      <div
        className="gallery__stage"
        onMouseEnter={() => canHover() && setZoom(true)}
        onMouseLeave={() => canHover() && setZoom(false)}
        onMouseMove={panTo}
        onClick={() => {
          if (!canHover()) setZoom((z) => !z);
        }}
      >
        <Image
          src={current.url}
          alt={current.alt ?? name}
          fill
          priority
          quality={85}
          sizes="(max-width: 1024px) 100vw, 60vw"
          style={{ transformOrigin: origin }}
          className={`gallery__img ${zoom ? "is-zoom" : ""}`}
        />
        <span className="gallery__zoomhint gallery__zoomhint--mouse" aria-hidden="true">Passe o mouse para ampliar</span>
        <span className="gallery__zoomhint gallery__zoomhint--touch" aria-hidden="true">Toque para ampliar</span>
      </div>

      {list.length > 1 && (
        <ul className="gallery__thumbs">
          {list.map((img, index) => (
            <li key={img.id}>
              <button
                type="button"
                className={`gallery__thumb ${index === active ? "is-active" : ""}`}
                onClick={() => setActive(index)}
                aria-label={`Ver imagem ${index + 1} de ${name}`}
              >
                <Image src={img.url} alt="" fill sizes="80px" className="gallery__thumb-img" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
