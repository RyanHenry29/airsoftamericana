// language: TS, file: apps/api/src/lib/banner-columns.ts, target: Node/Fastify
/**
 * Compatibilidade de esquema para banners: as colunas `image_alt` e
 * `image_mobile_upload_id` (passo 034), as de exibição `fit`/`focal_*`/
 * `image_width`/`image_height` (passo 038) e `text_in_image` (passo 047)
 * só entram em produção quando o
 * bootstrap com papel DDL roda — o papel de runtime não tem DDL de propósito.
 * Enquanto elas não existirem, leitura/escrita usam o conjunto antigo de
 * colunas em vez de derrubar a home e o cadastro de banner com 500.
 * Quando a migração for aplicada, instâncias novas passam a ver as colunas
 * automaticamente (o cache é por processo).
 */
import { sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";

export type BannerCompat = {
  imageAlt: boolean;
  imageMobileUploadId: boolean;
  /** fit + focal_x + focal_y presentes (passo 038 completo neste bloco). */
  fit: boolean;
  /** image_width + image_height presentes. */
  imageSize: boolean;
  /** text_in_image presente (passo 047). */
  textInImage: boolean;
};

let cache: Promise<BannerCompat> | null = null;

export function bannerCompat(db: Db): Promise<BannerCompat> {
  cache ??= (async () => {
    try {
      const res = (await db.execute(
        sql`select column_name from information_schema.columns
            where table_schema = 'public' and table_name = 'banners'
              and column_name in ('image_alt', 'image_mobile_upload_id', 'fit', 'focal_x', 'focal_y', 'image_width', 'image_height', 'text_in_image')`,
      )) as unknown as { rows?: Array<{ column_name: string }> } | Array<{ column_name: string }>;
      const rows = Array.isArray(res) ? res : (res.rows ?? []);
      const names = new Set(rows.map((r) => r.column_name));
      return {
        imageAlt: names.has("image_alt"),
        imageMobileUploadId: names.has("image_mobile_upload_id"),
        fit: names.has("fit") && names.has("focal_x") && names.has("focal_y"),
        imageSize: names.has("image_width") && names.has("image_height"),
        textInImage: names.has("text_in_image"),
      };
    } catch {
      return { imageAlt: false, imageMobileUploadId: false, fit: false, imageSize: false, textInImage: false };
    }
  })();
  return cache;
}

/** Colunas selecionáveis de banners conforme o esquema vivo no banco. */
export function bannerSelectCols(compat: BannerCompat) {
  return {
    id: schema.banners.id,
    title: schema.banners.title,
    subtitle: schema.banners.subtitle,
    eyebrow: schema.banners.eyebrow,
    ctaLabel: schema.banners.ctaLabel,
    imageDesktop: schema.banners.imageDesktop,
    imageMobile: schema.banners.imageMobile,
    imageUploadId: schema.banners.imageUploadId,
    ...(compat.imageMobileUploadId ? { imageMobileUploadId: schema.banners.imageMobileUploadId } : {}),
    ...(compat.imageAlt ? { imageAlt: schema.banners.imageAlt } : {}),
    link: schema.banners.link,
    kind: schema.banners.kind,
    startsAt: schema.banners.startsAt,
    endsAt: schema.banners.endsAt,
    active: schema.banners.active,
    position: schema.banners.position,
    ...(compat.fit
      ? {
          fit: schema.banners.fit,
          focalX: schema.banners.focalX,
          focalY: schema.banners.focalY,
        }
      : {}),
    ...(compat.imageSize
      ? {
          imageWidth: schema.banners.imageWidth,
          imageHeight: schema.banners.imageHeight,
        }
      : {}),
    ...(compat.textInImage ? { textInImage: schema.banners.textInImage } : {}),
    createdAt: schema.banners.createdAt,
  };
}
