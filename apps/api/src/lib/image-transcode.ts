// language: TS, file: apps/api/src/lib/image-transcode.ts, target: Node/Fastify
/**
 * Converte qualquer foto enviada (produto/banner) para WebP leve no SERVIDOR,
 * independente do cliente: o picker do admin já converte no browser, mas a API
 * não pode confiar nisso — handlers aceitam JPEG/PNG até 1MB e gravariam os
 * bytes originais. `.rotate()` aplica a orientação EXIF antes do resize, e
 * `fit:"inside"` + `withoutEnlargement` só reduz, nunca corta proporção nem
 * amplia. Qualquer erro do sharp devolve o buffer original intacto
 * (`converted:false`) — o upload continua como era antes, nunca lança.
 */
import sharp from "sharp";
import { parseImageSize } from "./image-dims.js";

export type TranscodeToWebpOptions = {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
};

export type TranscodeToWebpResult = {
  buffer: Buffer;
  /** "image/webp" quando converteu; mime farejado dos bytes originais no fallback. */
  mime: string;
  width: number | null;
  height: number | null;
  converted: boolean;
};

function sniffOriginalMime(buf: Buffer): string {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    buf.length >= 12 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return "application/octet-stream";
}

export async function transcodeToWebp(
  buf: Buffer,
  options: TranscodeToWebpOptions = {},
): Promise<TranscodeToWebpResult> {
  const { maxWidth, maxHeight, quality = 82 } = options;
  try {
    const { data, info } = await sharp(buf)
      .rotate()
      .resize({ width: maxWidth, height: maxHeight, fit: "inside", withoutEnlargement: true })
      .webp({ quality, effort: 4 })
      .toBuffer({ resolveWithObject: true });
    return {
      buffer: data,
      mime: "image/webp",
      width: info.width,
      height: info.height,
      converted: true,
    };
  } catch {
    const dims = parseImageSize(buf);
    return {
      buffer: buf,
      mime: sniffOriginalMime(buf),
      width: dims?.width ?? null,
      height: dims?.height ?? null,
      converted: false,
    };
  }
}
