// language: TSX, file: apps/store/src/app/components/HeroCarousel.tsx, target: Next.js App Router
// Carrossel do hero em tela cheia (a arte já carrega o texto dela).
// O palco se adapta ao formato real de cada imagem: a proporção natural
// medida no carregamento vira o aspect-ratio do viewport (com clamp), e a
// imagem usa object-fit: contain sobre o fundo borrado da mesma arte —
// qualquer proporção entra inteira, sem corte de texto ou de laterais.
// Sem banner com imagem, este componente nem é montado.
"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

export type HeroSlide = {
  id: string;
  image: string;
  mobileImage?: string;
  href?: string;
  alt: string;
};

const AUTOPLAY_MS = 6000;

// Limites do palco adaptativo: fora desta faixa a arte entra inteira com
// barras preenchidas pelo fundo borrado, sem esticar nem cortar.
const MIN_RATIO = 0.75;
const MAX_RATIO = 3;

export function HeroCarousel({ slides, heading }: { slides: HeroSlide[]; heading?: string }) {
  const [index, setIndex] = useState(0);
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const touchX = useRef<number | null>(null);
  const count = slides.length;

  const go = useCallback(
    (next: number) => {
      if (count === 0) return;
      setIndex(((next % count) + count) % count);
    },
    [count],
  );

  const measure = useCallback((id: string, img: HTMLImageElement | null) => {
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    const ratio = img.naturalWidth / img.naturalHeight;
    setRatios((prev) => (prev[id] === ratio ? prev : { ...prev, [id]: ratio }));
  }, []);

  // Ao cruzar o breakpoint, a <picture> troca a fonte (arte de celular):
  // remede as imagens já carregadas para o palco acompanhar a fonte nova.
  useEffect(() => {
    const onResize = () => {
      document
        .querySelectorAll<HTMLImageElement>(".hero-carousel__slide img")
        .forEach((img) => measure(img.closest<HTMLElement>("[data-slide-id]")?.dataset.slideId ?? "", img));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [measure]);

  // Troca automática contínua: sem pausa no hover/foco (pedido do lojista);
  // só respeita quem pediu menos movimento ao sistema.
  useEffect(() => {
    if (count <= 1) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = window.setInterval(() => {
      setIndex((i) => (i + 1) % count);
    }, AUTOPLAY_MS);
    return () => window.clearInterval(t);
  }, [count]);

  if (count === 0) return null;

  const measuredRatio = ratios[slides[index]?.id ?? ""];
  const viewportRatio = measuredRatio ? Math.min(MAX_RATIO, Math.max(MIN_RATIO, measuredRatio)) : undefined;

  return (
    <section
      className="hero-carousel"
      aria-roledescription="carrossel"
      aria-label="Banner em destaque"
      onTouchStart={(e) => {
        touchX.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        if (touchX.current == null) return;
        const dx = (e.changedTouches[0]?.clientX ?? touchX.current) - touchX.current;
        touchX.current = null;
        if (Math.abs(dx) > 40) go(index + (dx < 0 ? 1 : -1));
      }}
    >
      <h1 className="sr-only">{heading || slides[0]?.alt || "Destaques da loja"}</h1>
      <div
        className="hero-carousel__viewport"
        style={viewportRatio ? { aspectRatio: String(viewportRatio) } : undefined}
      >
        <div className="hero-carousel__track" style={{ transform: `translateX(-${index * 100}%)` }}>
        {slides.map((slide, i) => {
          const active = i === index;
          // <picture>: celular usa a arte própria (4:5) quando cadastrada;
          // sem ela, cai para a imagem principal (recorte por object-fit).
          const img = (
            <picture className="hero-carousel__picture">
              {slide.mobileImage ? <source media="(max-width: 767px)" srcSet={slide.mobileImage} /> : null}
              <img
                src={slide.image}
                alt={active ? slide.alt : ""}
                className="hero-carousel__img"
                loading="eager"
                fetchPriority={i === 0 ? "high" : undefined}
                decoding="async"
                ref={(el) => {
                  // Imagem vinda do cache pode não disparar onLoad depois da
                  // hidratação: mede no commit se ela já está completa.
                  if (el?.complete) measure(slide.id, el);
                }}
                onLoad={(e) => measure(slide.id, e.currentTarget)}
              />
            </picture>
          );
          return (
            <div
              key={slide.id}
              data-slide-id={slide.id}
              className={`hero-carousel__slide${active ? " is-active" : ""}`}
              aria-hidden={!active}
            >
              <span
                className="hero-carousel__bg"
                aria-hidden="true"
                style={{ backgroundImage: `url("${slide.image.replace(/"/g, "")}")` }}
              />
              {slide.href ? (
                <Link href={slide.href} className="hero-carousel__link" tabIndex={active ? 0 : -1} aria-label={slide.alt}>
                  {img}
                </Link>
              ) : (
                img
              )}
            </div>
          );
        })}
        </div>
      </div>

      <p className="sr-only" role="status">
        Banner {index + 1} de {count}: {slides[index]?.alt}
      </p>
    </section>
  );
}
