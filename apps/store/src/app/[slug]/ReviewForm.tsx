// language: TSX, file: apps/store/src/app/[slug]/ReviewForm.tsx, target: Next.js App Router
// Formulário de avaliação (PDP-04): só comprador logado envia; a avaliação
// nasce pendente e só aparece na página após moderação no admin. Nota com
// rótulo textual, pergunta de recomendação obrigatória e foto opcional
// comprimida para WebP no envio (base64 puro, máx. 1280px, qualidade 0.82).
"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, Star, ThumbsDown, ThumbsUp, X } from "lucide-react";
import { API_URL } from "../lib/store";

const RATING_LABELS = ["Péssimo", "Ruim", "Regular", "Bom", "Excelente"] as const;
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const PHOTO_MAX_BYTES = 12 * 1024 * 1024;
const PHOTO_MAX_DIM = 1280;
const PHOTO_QUALITY = 0.82;

type FieldErrors = { rating?: string; recommended?: string; body?: string; photo?: string };

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("imagem não carregou"));
    img.src = src;
  });
}

function isSupportedPhoto(file: File): boolean {
  if (PHOTO_TYPES.has(file.type)) return true;
  // Alguns navegadores não declaram o tipo em WebP: aceita pela extensão.
  return file.type === "" && /\.(jpe?g|png|webp)$/i.test(file.name);
}

/** Foto escolhida → base64 WebP (sem o prefixo data:) reduzida a 1280px. */
async function fileToWebpBase64(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(url);
    if (img.naturalWidth <= 0 || img.naturalHeight <= 0) throw new Error("imagem vazia");
    const scale = Math.min(1, PHOTO_MAX_DIM / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas indisponível");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/webp", PHOTO_QUALITY);
    if (!dataUrl.startsWith("data:image/webp")) throw new Error("WebP indisponível");
    return dataUrl.slice(dataUrl.indexOf(",") + 1);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function ReviewForm({ slug }: { slug: string }) {
  const [rating, setRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [recommended, setRecommended] = useState<boolean | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  const starRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const recRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const photoButtonRef = useRef<HTMLButtonElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    },
    [],
  );

  const shownRating = hoverRating || rating;
  const ratingText = shownRating > 0 ? `${shownRating} – ${RATING_LABELS[shownRating - 1]}` : "Escolha uma nota";

  function clearError(key: keyof FieldErrors) {
    setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
  }

  function selectRating(n: number, moveFocus = false) {
    setRating(n);
    clearError("rating");
    if (moveFocus) starRefs.current[n - 1]?.focus();
  }

  function starsKeyDown(e: React.KeyboardEvent, n: number) {
    let target: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") target = n >= 5 ? 1 : n + 1;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") target = n <= 1 ? 5 : n - 1;
    else if (e.key === "Home") target = 1;
    else if (e.key === "End") target = 5;
    if (target === null) return;
    e.preventDefault();
    selectRating(target, true);
  }

  function selectRecommended(value: boolean, moveFocus = false) {
    setRecommended(value);
    clearError("recommended");
    if (moveFocus) recRefs.current[value ? 0 : 1]?.focus();
  }

  function recommendedKeyDown(e: React.KeyboardEvent, value: boolean) {
    let target: boolean | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") target = !value;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") target = !value;
    else if (e.key === "Home") target = true;
    else if (e.key === "End") target = false;
    if (target === null) return;
    e.preventDefault();
    selectRecommended(target, true);
  }

  function revokePreview() {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  }

  function removePhoto() {
    revokePreview();
    setPhotoFile(null);
    setPhotoPreview(null);
    if (fileRef.current) fileRef.current.value = "";
    clearError("photo");
  }

  function onPhotoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    if (!file) return;
    if (!isSupportedPhoto(file)) {
      setErrors((prev) => ({ ...prev, photo: "Escolha uma foto JPG, PNG ou WebP." }));
      e.target.value = "";
      return;
    }
    if (file.size === 0 || file.size > PHOTO_MAX_BYTES) {
      setErrors((prev) => ({ ...prev, photo: "A foto deve ter no máximo 12 MB." }));
      e.target.value = "";
      return;
    }
    revokePreview();
    const url = URL.createObjectURL(file);
    previewUrlRef.current = url;
    setPhotoFile(file);
    setPhotoPreview(url);
    clearError("photo");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const nextErrors: FieldErrors = {};
    if (rating < 1) nextErrors.rating = "Escolha uma nota de 1 a 5.";
    if (recommended === null) nextErrors.recommended = "Diga se você recomenda este produto.";
    if (body.trim().length < 3) nextErrors.body = "Escreva um pouco sobre o produto.";
    setErrors(nextErrors);
    setState("idle");
    setMessage("");
    if (nextErrors.rating || nextErrors.recommended || nextErrors.body) {
      if (nextErrors.rating) starRefs.current[rating > 0 ? rating - 1 : 0]?.focus();
      else if (nextErrors.recommended) recRefs.current[recommended === false ? 1 : 0]?.focus();
      else bodyRef.current?.focus();
      return;
    }
    setState("sending");
    try {
      let photo: string | undefined;
      if (photoFile) {
        try {
          photo = await fileToWebpBase64(photoFile);
        } catch {
          setState("idle");
          setErrors({ photo: "Não foi possível preparar esta foto. Tente outra imagem." });
          photoButtonRef.current?.focus();
          return;
        }
      }
      const res = await fetch(`${API_URL}/api/store/products/${encodeURIComponent(slug)}/reviews`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          rating,
          recommended,
          title: title.trim() || undefined,
          body: body.trim(),
          ...(photo ? { photo } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!res.ok) {
        setState("error");
        setMessage(
          res.status === 401
            ? "Entre na conta para avaliar."
            : (json.error?.message ?? "Não foi possível enviar a avaliação."),
        );
        return;
      }
      setState("done");
      setMessage("Avaliação enviada. Ela aparece aqui após a moderação.");
      setRating(0);
      setRecommended(null);
      setTitle("");
      setBody("");
      removePhoto();
    } catch {
      setState("error");
      setMessage("Erro de conexão. Tente de novo.");
    }
  }

  const recOptions = [
    { value: true, label: "Sim" },
    { value: false, label: "Não" },
  ];

  return (
    <form className="pdp__review-form" onSubmit={submit} noValidate aria-labelledby="review-form-title">
      <p className="pdp__review-form-title" id="review-form-title">Avaliar este produto</p>

      <div>
        <p className="pdp__field-label" id="review-rating-label">Sua nota</p>
        <div className="pdp__stars-row" onMouseLeave={() => setHoverRating(0)}>
          <div
            className="pdp__stars"
            role="radiogroup"
            aria-labelledby="review-rating-label"
            aria-required="true"
            aria-invalid={errors.rating ? true : undefined}
            aria-describedby={errors.rating ? "review-rating-error" : undefined}
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                ref={(el) => {
                  starRefs.current[n - 1] = el;
                }}
                type="button"
                role="radio"
                aria-checked={rating === n}
                aria-label={`Nota ${n} de 5: ${RATING_LABELS[n - 1]}`}
                tabIndex={rating > 0 ? (rating === n ? 0 : -1) : n === 1 ? 0 : -1}
                className={`pdp__star${shownRating >= n ? " is-on" : ""}`}
                onClick={() => selectRating(n)}
                onMouseEnter={() => setHoverRating(n)}
                onKeyDown={(e) => starsKeyDown(e, n)}
              >
                <Star size={24} strokeWidth={1.75} fill={shownRating >= n ? "currentColor" : "none"} aria-hidden="true" />
              </button>
            ))}
          </div>
          <p className="pdp__rating-label" role="status" aria-live="polite">{ratingText}</p>
        </div>
        {errors.rating && (
          <p className="pdp__field-error" id="review-rating-error" role="alert">{errors.rating}</p>
        )}
      </div>

      <div>
        <p className="pdp__field-label" id="review-recommended-label">Você recomenda este produto?</p>
        <div
          className="pdp__rec-group"
          role="radiogroup"
          aria-labelledby="review-recommended-label"
          aria-required="true"
          aria-invalid={errors.recommended ? true : undefined}
          aria-describedby={errors.recommended ? "review-recommended-error" : undefined}
        >
          {recOptions.map((opt, i) => (
            <button
              key={opt.label}
              ref={(el) => {
                recRefs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={recommended === opt.value}
              tabIndex={recommended === null ? (i === 0 ? 0 : -1) : recommended === opt.value ? 0 : -1}
              className={`pdp__rec-option${recommended === opt.value ? " is-on" : ""}`}
              onClick={() => selectRecommended(opt.value)}
              onKeyDown={(e) => recommendedKeyDown(e, opt.value)}
            >
              {opt.value ? <ThumbsUp size={18} aria-hidden="true" /> : <ThumbsDown size={18} aria-hidden="true" />}
              {opt.label}
            </button>
          ))}
        </div>
        {errors.recommended && (
          <p className="pdp__field-error" id="review-recommended-error" role="alert">{errors.recommended}</p>
        )}
      </div>

      <div>
        <label className="pdp__field-label" htmlFor="review-title">Título <span>(opcional)</span></label>
        <input
          id="review-title"
          name="title"
          className="footer__input pdp__review-input"
          type="text"
          placeholder="Título (opcional)"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={120}
          autoComplete="off"
        />
      </div>

      <div>
        <label className="pdp__field-label" htmlFor="review-body">Sua avaliação</label>
        <textarea
          id="review-body"
          name="body"
          ref={bodyRef}
          className="footer__input pdp__review-input"
          placeholder="Como foi o produto?"
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            clearError("body");
          }}
          rows={3}
          required
          aria-required="true"
          aria-invalid={errors.body ? true : undefined}
          aria-describedby={errors.body ? "review-body-error" : undefined}
        />
        {errors.body && (
          <p className="pdp__field-error" id="review-body-error" role="alert">{errors.body}</p>
        )}
      </div>

      <div>
        <p className="pdp__field-label" id="review-photo-label">Foto <span>(opcional)</span></p>
        <input
          ref={fileRef}
          hidden
          type="file"
          name="photo"
          accept="image/jpeg,image/png,image/webp"
          onChange={onPhotoChange}
        />
        <button
          ref={photoButtonRef}
          type="button"
          className="pdp__photo-add"
          onClick={() => fileRef.current?.click()}
          aria-describedby={`review-photo-help${errors.photo ? " review-photo-error" : ""}`}
          aria-invalid={errors.photo ? true : undefined}
        >
          <ImagePlus size={18} aria-hidden="true" />
          {photoFile ? "Trocar foto" : "Adicionar foto"}
        </button>
        <p className="pdp__field-help" id="review-photo-help">Foto aparece na avaliação após a moderação.</p>
        {photoPreview && (
          <div className="pdp__photo-preview">
            {/* blob: local — next/image não otimiza object URL */}
            <img className="pdp__photo-img" src={photoPreview} alt="Prévia da foto selecionada" width={160} height={120} />
            <button type="button" className="pdp__photo-remove" onClick={removePhoto}>
              <X size={18} aria-hidden="true" />
              Remover foto
            </button>
          </div>
        )}
        {errors.photo && (
          <p className="pdp__field-error" id="review-photo-error" role="alert">{errors.photo}</p>
        )}
      </div>

      <button type="submit" className="btn-primary" disabled={state === "sending"} style={{ minHeight: 44 }} aria-busy={state === "sending"}>
        {state === "sending" ? "Enviando…" : "Enviar avaliação"}
      </button>
      {state === "done" && (
        <p className="pcard-notify__msg" role="status">{message}</p>
      )}
      {state === "error" && (
        <p className="pcard-notify__msg" role="alert">{message}</p>
      )}
    </form>
  );
}
