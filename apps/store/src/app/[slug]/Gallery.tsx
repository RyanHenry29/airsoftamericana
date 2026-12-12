// language: TSX, file: apps/store/src/app/[slug]/Gallery.tsx, target: Next.js App Router
// Galeria do produto: imagem principal + miniaturas, com zoom no hover.
"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import type { StoreImage } from "../lib/store";

export function Gallery({ images, name }: { images: StoreImage[]; name: string }) {
  const [active, setActive] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [origin, setOrigin] = useState("50% 50%");
  // Toque em curso: início e se virou arraste (pan) — arraste não pode virar
  // o clique que desliga o zoom logo em seguida.
  const touchRef = useRef<{ startX: number; startY: number; moved: boolean } | null>(null);
  const list = images.length > 0 ? images : [];
  const current = list[active] ?? list[0]!;

  // No celular não há hover: o toque precisa alternar o zoom sozinho. Antes o
  // tap disparava mouseenter (zoom on) + click (zoom off) e nada acontecia.
  const canHover = () =>
    typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches;

  function originAt(el: HTMLDivElement, clientX: number, clientY: number) {
    const r = el.getBoundingClientRect();
    const x = Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100));
    const y = Math.min(100, Math.max(0, ((clientY - r.top) / r.height) * 100));
    setOrigin(`${x}% ${y}%`);
  }

  function panTo(e: React.MouseEvent<HTMLDivElement>) {
    originAt(e.currentTarget, e.clientX, e.clientY);
  }

  // Toque: a origem do zoom nasce no ponto do dedo (não no centro) e, já
  // ampliado, arrastar move a origem junto — pan simples por touchmove.
  // Sem hover o gesto é só do toque; com hover (desktop) quem manda é o mouse.
  // Multi-toque (pinch) fica fora: não lutamos com o gesto nativo do navegador.
  function onTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    if (canHover() || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (!t) return;
    touchRef.current = { startX: t.clientX, startY: t.clientY, moved: false };
    originAt(e.currentTarget, t.clientX, t.clientY);
  }

  function onTouchMove(e: React.TouchEvent<HTMLDivElement>) {
    const start = touchRef.current;
    if (canHover() || !zoom || !start || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (!t) return;
    if (Math.hypot(t.clientX - start.startX, t.clientY - start.startY) > 10) start.moved = true;
    originAt(e.currentTarget, t.clientX, t.clientY);
  }

  if (list.length === 0) {
    return (
      <div className="gallery gallery--empty" role="img" aria-label={`Sem foto disponível para ${name}`}>
        <span aria-hidden="true">{name.slice(0, 2).toUpperCase()}</span>
      </div>
    );
  }

  return (
    <div className="gallery">
      <div
        className="gallery__stage"
        role="button"
        tabIndex={0}
        aria-label={zoom ? `Reduzir imagem de ${name}` : `Ampliar imagem de ${name}`}
        aria-pressed={zoom}
        onMouseEnter={() => canHover() && setZoom(true)}
        onMouseLeave={() => canHover() && setZoom(false)}
        onMouseMove={panTo}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        style={{ touchAction: zoom ? "none" : undefined }}
        onClick={() => {
          if (canHover()) return;
          // Arraste de pan não é toque: soltar o dedo após arrastar não desliga.
          if (touchRef.current?.moved) {
            touchRef.current.moved = false;
            return;
          }
          setZoom((z) => !z);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && zoom) {
            e.preventDefault();
            setZoom(false);
            e.currentTarget.focus();
          } else if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setZoom((z) => !z);
          }
        }}
      >
        {/* Primeira foto é o LCP da PDP: priority/eager só nela; troca via
            miniatura é interação do usuário, sem preload. sizes segue o CSS:
            coluna única até 900px, ~metade do shell (1320px) acima disso. */}
        <Image
          src={current.url}
          alt={current.alt ?? name}
          fill
          priority={active === 0}
          loading={active === 0 ? "eager" : "lazy"}
          fetchPriority={active === 0 ? "high" : undefined}
          quality={85}
          sizes="(max-width: 900px) 100vw, (min-width: 1400px) 620px, 50vw"
          style={{ transformOrigin: origin }}
          className={`gallery__img ${zoom ? "is-zoom" : ""}`}
        />
        <span className="gallery__zoomhint gallery__zoomhint--mouse" aria-hidden="true">Passe o mouse para ampliar</span>
        <span className="gallery__zoomhint gallery__zoomhint--touch" aria-hidden="true">Toque para ampliar</span>
      </div>

      {list.length > 1 && (
        <ul className="gallery__thumbs" aria-label={`Miniaturas de ${name}`}>
          {list.map((img, index) => (
            <li key={img.id}>
              <button
                type="button"
                className={`gallery__thumb ${index === active ? "is-active" : ""}`}
                onClick={() => setActive(index)}
                aria-label={`Ver imagem ${index + 1} de ${name}`}
                aria-pressed={index === active}
              >
                <Image src={img.url} alt="" fill loading="lazy" sizes="72px" className="gallery__thumb-img" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
