// language: TSX, file: apps/store/src/app/components/HeroCarousel.tsx, target: Next.js App Router
// Carrossel do hero em tela cheia. O palco é UM SÓ para todos os slides:
// segue a proporção do primeiro banner, sem altura fixa em px — a altura
// não pula na troca. Cada slide escolhe como preencher o palco: inteira
// (contain sobre o fundo desfoque da própria arte) ou preencher (cover
// cortando pelo ponto focal cadastrado).
// No celular: com arte 4:5 cadastrada, ela ocupa o palco inteira; sem ela, a
// arte de desktop aparece completa (contain sobre o desfoque), nunca cortada.
// Banner com texto na arte (textInImage) não recebe título nem botão por
// cima — o banner inteiro é o link. Sem texto na arte, título e CTA vão
// sobre a imagem no desktop e abaixo dela no celular.
"use client";

import Link from "next/link";
import { getImageProps } from "next/image";
import { Pause, Play } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { clampMobileStageRatio, clampStageRatio } from "../lib/hero-stage";

export type HeroSlide = {
  id: string;
  image: string;
  mobileImage?: string;
  href?: string;
  alt: string;
  subtitle?: string;
  ctaLabel?: string;
  /** true (ou ausente) = a arte já traz texto/botão: nenhum texto sobreposto. */
  textInImage?: boolean;
  /** contain = arte inteira sobre fundo desfoque; cover = preencher cortando pelo foco. */
  fit?: string;
  focalX?: number;
  focalY?: number;
  /** Tamanho real da arte enviada; sem ele, a proporção é medida no load. */
  width?: number;
  height?: number;
};

const AUTOPLAY_MS = 6000;

// Proporção do palco mora em lib/hero-stage (testável sem DOM): faixa sã
// 1.6–3.2 a partir do primeiro banner no desktop; no celular, a proporção
// da imagem realmente usada.

export function HeroCarousel({ slides, heading }: { slides: HeroSlide[]; heading?: string }) {
  const [index, setIndex] = useState(0);
  // Hover, foco e o botão pausar seguram a troca separadamente: sair com o
  // mouse não retoma o autoplay enquanto o foco segue no carrossel, e pausar
  // pelo botão vale independente de hover/foco (só retoma no próprio botão).
  const [hoverHold, setHoverHold] = useState(false);
  const [focusHold, setFocusHold] = useState(false);
  const [paused, setPaused] = useState(false);
  // Quem pediu menos movimento ao sistema nunca vê autoplay — e o botão de
  // pausa, sem timer para segurar, sai de cena nesse caso.
  const [reducedMotion, setReducedMotion] = useState(false);
  // Reinicia a contagem do autoplay a cada navegação manual (swipe no toque).
  const [cycle, setCycle] = useState(0);
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const touchX = useRef<number | null>(null);
  const count = slides.length;
  const hold = hoverHold || focusHold || paused;

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const go = useCallback(
    (next: number) => {
      if (count === 0) return;
      setIndex(((next % count) + count) % count);
      setCycle((c) => c + 1);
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
  // runtime já é da fonte que o <picture> escolheu nesta largura). Com arte
  // de celular própria e ainda sem medida, vale o 4:5 padrão do helper — a
  // proporção desktop só travaria o palco largo e saltaria ao carregar.
  const mobileStageRatio = clampMobileStageRatio(
    measuredFirstRatio ?? (firstSlide?.mobileImage ? undefined : firstKnownRatio),
    !!firstSlide?.mobileImage,
  );

  // Troca automática contínua, segurável no hover/foco/botão pausar; quem
  // pediu menos movimento ao sistema nunca vê a troca automática.
  useEffect(() => {
    if (count <= 1 || hold || reducedMotion) return;
    const t = window.setInterval(() => {
      setIndex((i) => (i + 1) % count);
    }, AUTOPLAY_MS);
    return () => window.clearInterval(t);
  }, [count, hold, cycle, reducedMotion]);

  const sectionStyle = useMemo(
    () =>
      ({
        "--hero-ar": String(stageRatio),
        "--hero-ar-m": String(mobileStageRatio),
      }) as CSSProperties,
    [stageRatio, mobileStageRatio],
  );

  // Legendas do hero: o H1 é sempre a descrição da loja (leitor de tela); no
  // celular, a arte vira peça vertical e o texto da campanha entra por cima.
  const fullHeading = heading || slides[0]?.alt.trim() || "Destaques da loja";
  const activeSlide = slides[index];
  const activeAlt = activeSlide?.alt.trim() || "Banner em destaque";
  // Texto visível SÓ quando a arte NÃO traz texto embutido (textInImage
  // false explícito) e de campos próprios do banner preenchidos no painel
  // (subtítulo e texto do botão). Ausente conta como true: banner antigo
  // nunca ganha texto duplicado sobre a arte. O nome interno do banner
  // nunca aparece na loja — vive só no alt/aria.
  const artHasText = activeSlide?.textInImage !== false;
  const overlayText = artHasText ? "" : activeSlide?.subtitle?.trim() || "";
  const overlayCta = artHasText ? "" : activeSlide?.ctaLabel?.trim() || "";

  if (count === 0) return null;

  return (
    <section
      className={`hero-carousel${artHasText ? " hero-carousel--art-only" : ""}${count > 1 ? " hero-carousel--with-controls" : ""}`}
      style={sectionStyle}
      aria-roledescription="carrossel"
      aria-label="Banner em destaque"
      onMouseEnter={() => setHoverHold(true)}
      onMouseLeave={() => setHoverHold(false)}
      onFocus={() => setFocusHold(true)}
      onBlur={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) {
          setFocusHold(false);
        }
      }}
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
      {/* H1 filho direto da section: fora do palco, para a troca de arte ou
          o caption do celular nunca arrastarem o título para fora da árvore
          de acessibilidade. */}
      <h1 className="hero-carousel__title">{fullHeading}</h1>
      <div className="hero-carousel__viewport" data-fit={activeSlide?.fit === "cover" ? "cover" : "exact"}>
        <div className="hero-carousel__track" style={{ transform: `translateX(-${index * 100}%)` }}>
          {slides.map((slide, i) => {
            const active = i === index;
            const fitCover = slide.fit === "cover";
            const altText = slide.alt.trim() || "Banner em destaque";
            // <picture> otimizada: celular usa a arte própria (4:5) quando
            // cadastrada; sem ela, a principal. Primeiro slide com priority
            // (desktop E mobile), demais lazy. O fundo desfoque usa
            // miniatura w=64 do otimizador.
            const dW = slide.width ?? 1920;
            const dH = slide.height ?? 1080;
            const d = getImageProps({
              src: slide.image,
              width: dW,
              height: dH,
              sizes: "100vw",
              quality: 85,
              priority: i === 0,
              loading: i === 0 ? "eager" : "lazy",
              fetchPriority: i === 0 ? "high" : undefined,
              alt: altText,
            });
            const m = slide.mobileImage
              ? getImageProps({
                  src: slide.mobileImage,
                  width: dW,
                  height: dH,
                  sizes: "100vw",
                  quality: 85,
                  priority: i === 0,
                  loading: i === 0 ? "eager" : "lazy",
                  fetchPriority: i === 0 ? "high" : undefined,
                  alt: altText,
                })
              : null;
            const img = (
              <picture className="hero-carousel__picture">
                {m ? <source media="(max-width: 767px)" srcSet={m.props.srcSet} /> : null}
                <img
                  {...d.props}
                  alt={active ? altText : ""}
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
                  backgroundImage: `url("/_next/image?url=${encodeURIComponent(slide.image)}&w=64&q=75")`,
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
                  <Link href={slide.href} className="hero-carousel__link" tabIndex={active ? 0 : -1} aria-label={altText}>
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
                role="group"
                aria-roledescription="slide"
                aria-label={`${i + 1} de ${count}`}
                aria-hidden={!active}
              >
                {media}
              </div>
            );
          })}
        </div>
        {/* Setas só no desktop (CSS esconde no celular, que usa swipe). */}
        {count > 1 ? (
          <>
            <button
              type="button"
              className="hero-carousel__arrow hero-carousel__arrow--prev"
              onClick={() => go(index - 1)}
              aria-label="Banner anterior"
            >
              ‹
            </button>
            <button
              type="button"
              className="hero-carousel__arrow hero-carousel__arrow--next"
              onClick={() => go(index + 1)}
              aria-label="Próximo banner"
            >
              ›
            </button>
          </>
        ) : null}
      </div>

      {/* Caption só quando a arte NÃO tem texto embutido: sobre a imagem no
          desktop e abaixo dela no celular (ver home.css). */}
      {overlayText || overlayCta ? (
        <div className="hero-carousel__head">
          {overlayText ? <p className="hero-carousel__campaign">{overlayText}</p> : null}
          {overlayCta ? (
            <Link href={activeSlide?.href || "/catalogo"} className="btn-primary hero-carousel__cta">
              {overlayCta}
            </Link>
          ) : null}
        </div>
      ) : null}

      {/* Controles em faixa própria abaixo do palco. Com um slide só, nada
          disso existe. */}
      {count > 1 ? (
        <div className="hero-carousel__controls">
          <div className="hero-carousel__indicators">
            {slides.map((slide, i) => (
              <button
                key={slide.id}
                type="button"
                className={`hero-carousel__dot${i === index ? " is-active" : ""}`}
                aria-label={`Ir para o banner ${i + 1} de ${count}`}
                aria-current={i === index ? "true" : undefined}
                onClick={() => go(i)}
              >
                <span className="hero-carousel__dot-bar" aria-hidden="true" />
              </button>
            ))}
          </div>
          {!reducedMotion ? (
            <button
              type="button"
              className="hero-carousel__pause"
              aria-label={paused ? "Retomar carrossel" : "Pausar carrossel"}
              aria-pressed={paused}
              onClick={() => setPaused((p) => !p)}
            >
              {paused ? <Play size={18} aria-hidden="true" /> : <Pause size={18} aria-hidden="true" />}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* sr-only sem aria-live: autoplay não anuncia a cada troca; o texto
          segue legível na navegação/descoberta do leitor de tela. */}
      <p className="sr-only">
        Banner {index + 1} de {count}: {activeAlt}
      </p>
    </section>
  );
}
