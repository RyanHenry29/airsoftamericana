// language: TSX, file: apps/store/src/app/components/HeroCarousel.tsx, target: Next.js App Router
// Carrossel do hero em tela cheia. O palco é UM SÓ para todos os slides:
// segue a proporção do primeiro banner (travada na faixa sã) e nunca passa
// de min(72svh, 720px) — a altura não pula na troca e a loja não some da
// primeira tela. Cada slide escolhe como preencher o palco: inteira
// (contain sobre o fundo desfoque da própria arte) ou preencher (cover
// cortando pelo ponto focal cadastrado).
// No celular o hero é composto: arte em cover 4:5 com título e CTA sobre a
// base. Com arte 4:5 cadastrada, a arte ocupa o palco inteira e o texto
// extra sai de cena.
"use client";

import Link from "next/link";
import { getImageProps } from "next/image";
import { Pause, Play } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { clampMobileStageRatio, clampStageRatio, heroStageHeight } from "../lib/hero-stage";

export type HeroSlide = {
  id: string;
  image: string;
  mobileImage?: string;
  href?: string;
  alt: string;
  subtitle?: string;
  ctaLabel?: string;
  /** contain = arte inteira sobre fundo desfoque; cover = preencher cortando pelo foco. */
  fit?: string;
  focalX?: number;
  focalY?: number;
  /** Tamanho real da arte enviada; sem ele, a proporção é medida no load. */
  width?: number;
  height?: number;
};

const AUTOPLAY_MS = 6000;

// Proporção e teto do palco moram em lib/hero-stage (testáveis sem DOM):
// faixa sã 1.6–3.2 a partir do primeiro banner, altura ≤ min(72svh, 720px).

export function HeroCarousel({ slides, heading }: { slides: HeroSlide[]; heading?: string }) {
  const [index, setIndex] = useState(0);
  // Pausa explícita do operador (botão) + pausa enquanto hover/foco está no
  // carrossel: movimento automático >5s exige como parar (WCAG 2.2.2).
  const [paused, setPaused] = useState(false);
  const [hold, setHold] = useState(false);
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const [stageHeight, setStageHeight] = useState<number | null>(null);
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

  // Palco fixo: proporção do PRIMEIRO banner (conhecida da API ou medida no
  // load), nunca a do slide ativo — a altura não pula quando o carrossel troca.
  const firstSlide = slides[0];
  const firstKnownRatio =
    firstSlide?.width && firstSlide?.height ? firstSlide.width / firstSlide.height : undefined;
  const measuredFirstRatio = firstSlide ? ratios[firstSlide.id] : undefined;
  const stageRatio = clampStageRatio(firstKnownRatio ?? measuredFirstRatio);
  // Palco mobile pela imagem realmente usada no breakpoint (a medida de
  // runtime já é da fonte que o <picture> escolheu nesta largura).
  const mobileStageRatio = clampMobileStageRatio(
    measuredFirstRatio ?? firstKnownRatio,
    !!firstSlide?.mobileImage,
  );

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const calc = () => {
      if (!el.clientWidth) return;
      setStageHeight(heroStageHeight(el.clientWidth, stageRatio, window.innerHeight));
    };
    calc();
    window.addEventListener("resize", calc);
    return () => window.removeEventListener("resize", calc);
  }, [stageRatio]);

  // Troca automática contínua, segurável: botão de pausa, hover e foco no
  // carrossel param o relógio; quem pediu menos movimento ao sistema nunca
  // vê a troca automática.
  useEffect(() => {
    if (count <= 1 || paused || hold) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = window.setInterval(() => {
      setIndex((i) => (i + 1) % count);
    }, AUTOPLAY_MS);
    return () => window.clearInterval(t);
  }, [count, paused, hold]);

  const sectionStyle = useMemo(
    () =>
      ({
        "--hero-ar-m": String(mobileStageRatio),
        ...(stageHeight ? { "--hero-stage-h": `${stageHeight}px` } : {}),
      }) as CSSProperties,
    [stageHeight, mobileStageRatio],
  );

  // Legendas do hero: o H1 é sempre a descrição da loja (leitor de tela); no
  // celular, a arte vira peça vertical e o texto da campanha entra por cima.
  const fullHeading = heading || slides[0]?.alt || "Destaques da loja";
  const activeSlide = slides[index];
  // Texto visível sobre a arte SÓ de campos próprios do banner preenchidos
  // no painel (subtítulo e texto do botão). O nome interno do banner nunca
  // aparece na loja — vive só no alt/aria.
  const overlayText = activeSlide?.subtitle?.trim() || "";
  const overlayCta = activeSlide?.ctaLabel?.trim() || "";

  if (count === 0) return null;

  return (
    <section
      ref={sectionRef}
      className={`hero-carousel${slides[index]?.mobileImage ? " hero-carousel--art-only" : ""}`}
      style={sectionStyle}
      aria-roledescription="carrossel"
      aria-label="Banner em destaque"
      onMouseEnter={() => setHold(true)}
      onMouseLeave={() => setHold(false)}
      onFocus={() => setHold(true)}
      onBlur={() => setHold(false)}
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
      <div className={`hero-carousel__head${overlayText || overlayCta ? "" : " hero-carousel__head--bare"}`}>
        <h1 className="hero-carousel__title">{fullHeading}</h1>
        {overlayText ? <p className="hero-carousel__campaign">{overlayText}</p> : null}
        {overlayCta ? (
          <Link
            href={activeSlide?.href || "/catalogo"}
            className="btn-primary hero-carousel__cta"
            tabIndex={0}
          >
            {overlayCta}
          </Link>
        ) : null}
      </div>
      <div className="hero-carousel__viewport" data-fit={activeSlide?.fit === "cover" ? "cover" : "exact"}>
        <div className="hero-carousel__track" style={{ transform: `translateX(-${index * 100}%)` }}>
          {slides.map((slide, i) => {
            const active = i === index;
            const fitCover = slide.fit === "cover";
            // <picture> otimizada: celular usa a arte própria (4:5) quando
            // cadastrada; sem ela, a principal. Primeiro slide com priority,
            // demais lazy. O fundo desfoque usa miniatura w=64 do otimizador.
            const dW = slide.width ?? 1920;
            const dH = slide.height ?? 1080;
            const d = getImageProps({
              src: slide.image,
              width: dW,
              height: dH,
              sizes: "100vw",
              quality: 85,
              priority: i === 0,
              alt: slide.alt,
            });
            const m = slide.mobileImage
              ? getImageProps({ src: slide.mobileImage, width: dW, height: dH, sizes: "100vw", quality: 85, alt: slide.alt })
              : null;
            const img = (
              <picture className="hero-carousel__picture">
                {m ? <source media="(max-width: 767px)" srcSet={m.props.srcSet} /> : null}
                <img
                  {...d.props}
                  alt={active ? slide.alt : ""}
                  className="hero-carousel__img"
                  loading={i === 0 ? "eager" : "lazy"}
                  fetchPriority={i === 0 ? "high" : undefined}
                  decoding="async"
                  style={fitCover ? { objectPosition: `${slide.focalX ?? 50}% ${slide.focalY ?? 50}%` } : undefined}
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
                style={{
                  backgroundImage: `url("/_next/image?url=${encodeURIComponent(slide.image)}&w=64&q=40")`,
                }}
              />
            );
            const media = (
              <div
                className="hero-carousel__media"
                data-fit={fitCover ? "cover" : "contain"}
                data-mobile-art={slide.mobileImage ? "true" : undefined}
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

      {count > 1 ? (
        <button
          type="button"
          className="hero-carousel__pause"
          onClick={() => setPaused((p) => !p)}
          aria-pressed={paused}
          aria-label={paused ? "Reproduzir carrossel" : "Pausar carrossel"}
        >
          {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
        </button>
      ) : null}

      <p className="sr-only" role="status">
        Banner {index + 1} de {count}: {slides[index]?.alt}
      </p>
    </section>
  );
}
