// language: TSX, file: apps/store/src/app/components/HeroCarousel.tsx, target: Next.js App Router
// Carrossel do hero em tela cheia. No desktop o palco tem EXATAMENTE a
// proporção da arte ativa: a altura é calculada (largura / proporção, com
// teto), então não sobra faixa lateral — a arte preenche o palco de ponta a
// ponta. Só quando a janela é mais baixa que a proporção permite o palco usa
// cover e corta a sobra mínima, em vez de exibir barras.
// No celular o hero é composto: arte inteira sobre o desfoque dela mesma
// (sem corte), com título e CTA legíveis embaixo. Com arte 4:5 cadastrada,
// a arte ocupa o palco inteira e o texto extra sai de cena.
"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

export type HeroSlide = {
  id: string;
  image: string;
  mobileImage?: string;
  href?: string;
  alt: string;
  title?: string;
  subtitle?: string;
  ctaLabel?: string;
};

const AUTOPLAY_MS = 6000;

// Limites de sanidade para artes fora do comum (muito vertical ou muito
// panorâmica). Dentro da faixa a proporção medida manda.
const MIN_RATIO = 0.75;
const MAX_RATIO = 3;

// Teto do palco no desktop: 740px ou 80% da janela, o que for menor.
const DEFAULT_RATIO = 2.625;

export function HeroCarousel({ slides, heading }: { slides: HeroSlide[]; heading?: string }) {
  const [index, setIndex] = useState(0);
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const [stage, setStage] = useState<{ height: number | null; cover: boolean }>({
    height: null,
    cover: false,
  });
  const sectionRef = useRef<HTMLElement | null>(null);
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

  // A <picture> troca a fonte no breakpoint (arte de celular): remede as
  // imagens já carregadas para o palco acompanhar a fonte nova.
  useEffect(() => {
    const onResize = () => {
      document
        .querySelectorAll<HTMLImageElement>(".hero-carousel__slide img")
        .forEach((img) => measure(img.closest<HTMLElement>("[data-slide-id]")?.dataset.slideId ?? "", img));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [measure]);

  const activeId = slides[index]?.id ?? "";
  const measured = ratios[activeId];
  const viewportRatio = measured ? Math.min(MAX_RATIO, Math.max(MIN_RATIO, measured)) : undefined;

  // Desktop: altura = largura / proporção da arte ativa. Sem teto: o palco é
  // exatamente a arte, então nunca sobra faixa lateral em nenhuma largura.
  // O cover só entra quando a proporção medida é extrema e foi presa no
  // clamp — aí um corte mínimo vale mais que duas barras.
  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const calc = () => {
      const width = el.clientWidth;
      if (!width) return;
      const raw = viewportRatio ?? DEFAULT_RATIO;
      const ratio = Math.min(MAX_RATIO, Math.max(MIN_RATIO, raw));
      setStage({
        height: Math.round(width / ratio),
        cover: Math.abs(raw - ratio) > 0.01,
      });
    };
    calc();
    window.addEventListener("resize", calc);
    return () => window.removeEventListener("resize", calc);
  }, [viewportRatio]);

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

  const sectionStyle = useMemo(
    () =>
      stage.height
        ? ({ "--hero-stage-h": `${stage.height}px` } as CSSProperties)
        : undefined,
    [stage.height],
  );

  // Legendas do hero: o H1 é sempre a descrição da loja (leitor de tela); no
  // celular, a arte vira peça vertical e o texto da campanha entra por cima.
  const fullHeading = heading || slides[0]?.alt || "Destaques da loja";
  const [brandPart, ...restParts] = fullHeading.split(/\s+—\s+/);
  const hasSplit = restParts.length > 0;
  const titleLine = hasSplit ? restParts.join(" — ") : fullHeading || brandPart;
  const activeSlide = slides[index];
  const campaignTitle = activeSlide?.title?.trim() || titleLine;
  const campaignSubtitle = activeSlide?.subtitle?.trim() || "";

  if (count === 0) return null;

  return (
    <section
      ref={sectionRef}
      className={`hero-carousel${slides[index]?.mobileImage ? " hero-carousel--art-only" : ""}`}
      style={sectionStyle}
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
      <div className="hero-carousel__head">
        <h1 className="hero-carousel__title">{fullHeading}</h1>
        <p className="hero-carousel__campaign">{campaignTitle}</p>
        {campaignSubtitle ? <p className="hero-carousel__sub">{campaignSubtitle}</p> : null}
        <Link
          href={activeSlide?.href || "/catalogo"}
          className="btn-primary hero-carousel__cta"
          tabIndex={0}
        >
          {activeSlide?.ctaLabel || "Ver catálogo"}
        </Link>
      </div>
      <div className="hero-carousel__viewport" data-fit={stage.cover ? "cover" : "exact"}>
        <div className="hero-carousel__track" style={{ transform: `translateX(-${index * 100}%)` }}>
          {slides.map((slide, i) => {
            const active = i === index;
            const slideRatio = ratios[slide.id];
            const closed = slideRatio
              ? Math.min(MAX_RATIO, Math.max(MIN_RATIO, slideRatio))
              : undefined;
            // <picture>: celular usa a arte própria (4:5) quando cadastrada;
            // sem ela, cai para a imagem principal (que aparece inteira).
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
            const art = (
              <span
                className="hero-carousel__bg"
                aria-hidden="true"
                style={{ backgroundImage: `url("${slide.image.replace(/"/g, "")}")` }}
              />
            );
            const media = (
              <div
                className="hero-carousel__media"
                data-mobile-art={slide.mobileImage ? "true" : undefined}
                style={{ "--hero-slide-ratio": String(closed ?? DEFAULT_RATIO) } as CSSProperties}
              >
                {art}
                {slide.href ? (
                  <Link href={slide.href} className="hero-carousel__link" tabIndex={active ? 0 : -1} aria-label={slide.alt}>
                    {img}
                  </Link>
                ) : (
                  img
                )}
              </div>
            );
            return (
              <div
                key={slide.id}
                data-slide-id={slide.id}
                className={`hero-carousel__slide${active ? " is-active" : ""}`}
                aria-hidden={!active}
              >
                {media}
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
