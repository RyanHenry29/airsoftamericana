// language: TSX, file: apps/admin/src/app/components/ImagePicker.tsx, target: Next.js App Router
// Seletor de imagem: upload → canvas → WebP → POST → uploadId.
// Com `ratio`, recorta para aquela proporção (foto de produto, arte de celular).
// Sem `ratio`, preserva o formato natural da imagem (banner desktop): a loja
// adapta o palco à arte — nada é cortado no upload nem na exibição.
"use client";

import { useCallback, useRef, useState } from "react";
import { adminFetch, messageOf } from "../../lib/api";
import { Upload, X, RotateCcw } from "lucide-react";

const MAX_DIMENSION = 1920; // crop com proporção: largura final
const NATURAL_MAX_DIMENSION = 2400; // sem crop: maior lado da arte original
const WEBP_QUALITY = 0.82;

type ImagePickerProps = {
  /** Callback quando upload conclui com sucesso. Recebe uploadId, mime, sizeBytes e o tamanho final da arte. */
  onUpload: (uploadId: string, mime: string, sizeBytes: number, dims?: { width: number; height: number }) => void;
  /** Texto do botão enquanto não há imagem. */
  label?: string;
  /** Mostra preview da imagem já enviada (via uploadId). */
  currentUploadId?: string | null;
  /** Callback para remover a imagem atual. */
  onRemove?: () => void;
  /** Proporção do crop (largura/altura). Ausente = formato natural, sem recorte. */
  ratio?: number;
  /** Texto da dica sob o botão. */
  hint?: string;
  /** Endpoint de upload. Padrão: banners (guard banners:create). */
  uploadPath?: string;
  /**
   * Endpoint de storage (Supabase via Connect) tentado ANTES do uploadPath:
   * em sucesso, onUpload recebe a URL pública completa; em qualquer falha,
   * cai para o fluxo legado (banner_images) sem mostrar erro ao operador.
   */
  storagePath?: string;
};

export function ImagePicker({ onUpload, label = "Escolher imagem", currentUploadId, onRemove, ratio, hint, uploadPath, storagePath }: ImagePickerProps) {
  const targetRatio: number | null = ratio ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Preview local (dataURL do canvas) enquanto o upload ainda não está
  // vinculado a um banner — o endpoint público só serve imagem vinculada.
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  const [crop, setCrop] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const buildPreviewUrl = useCallback((id: string) => `/api/banners/image/${id}`, []);
  const previewUrl = localPreview ?? (currentUploadId ? buildPreviewUrl(currentUploadId) : null);

  // Carrega a imagem no canvas para crop
  const loadImageToCanvas = useCallback((file: File) => {
    return new Promise<void>((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return reject(new Error("Canvas não disponível"));

        // Calcula crop central na proporção alvo
        const srcW = img.width;
        const srcH = img.height;
        const srcRatio = srcW / srcH;

        let cropW: number, cropH: number, cropX: number, cropY: number;
        if (targetRatio == null) {
          // Formato natural: a arte entra inteira, sem recorte.
          cropW = srcW;
          cropH = srcH;
          cropX = 0;
          cropY = 0;
        } else if (srcRatio > targetRatio) {
          // Imagem mais larga que a proporção — corta nas laterais
          cropH = srcH;
          cropW = srcH * targetRatio;
          cropX = (srcW - cropW) / 2;
          cropY = 0;
        } else {
          // Imagem mais alta que a proporção — corta no topo/base
          cropW = srcW;
          cropH = srcW / targetRatio;
          cropX = 0;
          cropY = (srcH - cropH) / 2;
        }

        // Downscale se necessário (crop: pela largura; natural: pelo maior lado)
        const scale =
          targetRatio == null
            ? Math.min(1, NATURAL_MAX_DIMENSION / Math.max(cropW, cropH))
            : Math.min(1, MAX_DIMENSION / cropW);
        const outW = Math.round(cropW * scale);
        const outH = Math.round(cropH * scale);

        canvas.width = outW;
        canvas.height = outH;
        ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, outW, outH);

        setCrop({ x: cropX, y: cropY, w: cropW, h: cropH });
        resolve();
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Falha ao carregar imagem"));
      };
      img.src = url;
      imgRef.current = img;
    });
  }, [targetRatio]);

  // Converte canvas para base64 WebP
  const canvasToBase64 = useCallback((): string => {
    const canvas = canvasRef.current;
    if (!canvas) throw new Error("Canvas vazio");
    const dataUrl = canvas.toDataURL("image/webp", WEBP_QUALITY);
    return dataUrl.slice(dataUrl.indexOf(",") + 1); // remove "data:image/webp;base64,"
  }, []);

  // Upload para a API: storage (Connect) primeiro, legado como fallback.
  const upload = useCallback(async (base64: string) => {
    if (storagePath) {
      try {
        const resS = await adminFetch(storagePath, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ image: base64 }),
        });
        const jsonS = (await resS.json().catch(() => ({}))) as { url?: string; mime?: string; sizeBytes?: number };
        if (resS.ok && jsonS.url) {
          return {
            uploadId: jsonS.url,
            mime: jsonS.mime ?? "image/webp",
            sizeBytes: jsonS.sizeBytes ?? base64.length,
            width: canvasRef.current?.width,
            height: canvasRef.current?.height,
          };
        }
      } catch {
        // Storage indisponível: segue para o fluxo legado abaixo.
      }
    }
    const res = await adminFetch(uploadPath ?? "/api/admin/banners/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ image: base64 }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      uploadId?: string;
      mime?: string;
      sizeBytes?: number;
      width?: number | null;
      height?: number | null;
      error?: { code?: string; message?: string };
    };
    if (!res.ok || !json.uploadId) {
      throw new Error(json.error?.message ?? "Falha no upload");
    }
    // Após a validação, sabemos que uploadId existe
    return {
      uploadId: json.uploadId,
      mime: json.mime ?? "image/webp",
      sizeBytes: json.sizeBytes ?? base64.length,
      // Dimensões finais: a da API (lidas do arquivo) ou, na falta, as do canvas.
      width: json.width ?? canvasRef.current?.width,
      height: json.height ?? canvasRef.current?.height,
    };
  }, [uploadPath, storagePath]);

  const handleFileSelect = useCallback(async (file: File) => {
    if (!file.type.startsWith("image/")) {
      setError("Arquivo deve ser uma imagem (JPEG, PNG ou WebP)");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("Arquivo muito grande (máx. 10 MB antes do processamento)");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await loadImageToCanvas(file);
      setLocalPreview(canvasRef.current?.toDataURL("image/webp", WEBP_QUALITY) ?? null);
      const base64 = canvasToBase64();
      const result = await upload(base64);
      onUpload(
        result.uploadId,
        result.mime ?? "image/webp",
        result.sizeBytes ?? base64.length,
        result.width && result.height ? { width: result.width, height: result.height } : undefined,
      );
    } catch (e) {
      setError(messageOf(e, "Falha ao processar imagem"));
    } finally {
      setBusy(false);
    }
  }, [loadImageToCanvas, canvasToBase64, upload, buildPreviewUrl, onUpload]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFileSelect(file);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const file = e.dataTransfer.files[0];
    if (file) handleFileSelect(file);
  };

  const handleRemove = () => {
    setLocalPreview(null);
    setCrop(null);
    onRemove?.();
  };

  return (
    <div className="image-picker">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleInputChange}
        style={{ display: "none" }}
        disabled={busy}
      />

      {previewUrl ? (
        <div className="image-picker__preview" onDragOver={handleDragOver} onDrop={handleDrop}>
          <img src={previewUrl} alt="Preview do banner" />
          <div className="image-picker__actions">
            <button
              type="button"
              className="image-picker__btn"
              onClick={() => fileInputRef.current?.click()}
              disabled={busy}
              title="Trocar imagem"
            >
              <RotateCcw size={16} strokeWidth={2} />
            </button>
            <button
              type="button"
              className="image-picker__btn image-picker__btn--remove"
              onClick={handleRemove}
              disabled={busy}
              title="Remover imagem"
            >
              <X size={16} strokeWidth={2} />
            </button>
          </div>
          {crop && (
            <p className="image-picker__meta">
              {Math.round(canvasRef.current?.width ?? 0)} × {Math.round(canvasRef.current?.height ?? 0)} · WebP {Math.round(WEBP_QUALITY * 100)}%
            </p>
          )}
        </div>
      ) : (
        <button
          type="button"
          className="image-picker__dropzone"
          onClick={() => fileInputRef.current?.click()}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          disabled={busy}
        >
          <Upload size={28} strokeWidth={1.5} className="image-picker__icon" />
          <span className="image-picker__label">{label}</span>
          <span className="image-picker__hint">
            {hint ?? (targetRatio ? "JPEG, PNG ou WebP · recorte automático · WebP 82%" : "JPEG, PNG ou WebP · qualquer proporção, sem recorte · WebP 82%")}
          </span>
        </button>
      )}

      {error && <p className="image-picker__error" role="alert">{error}</p>}
      {busy && <p className="image-picker__busy">Processando e enviando…</p>}

      <canvas ref={canvasRef} style={{ display: "none" }} />
    </div>
  );
}