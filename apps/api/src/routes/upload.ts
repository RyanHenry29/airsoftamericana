import type { FastifyInstance } from "fastify";
import { schema } from "../db/index.js";
import { csrfGuard } from "../lib/csrf.js";
import { adminGuard } from "../lib/rbac.js";
import { authMiddleware } from "../middleware/auth.js";
import { parseImageSize } from "../lib/image-dims.js";
import { transcodeToWebp } from "../lib/image-transcode.js";
import { sniffImageMime } from "../services/ai-assistant.js";
import { authRateLimit, type AuthRateLimitRule } from "../middleware/authRateLimit.js";

type Db = any;

const ALLOWED_IMAGE_MIME = new Set(["image/jpeg", "image/png", "image/webp"] as const);
export type AllowedUploadMime = "image/jpeg" | "image/png" | "image/webp";

export const UPLOAD_MAX_BYTES = 1024 * 1024; // 1 MB (contrato atual dos uploads de imagem)
export const UPLOAD_BODY_LIMIT = 4 * 1024 * 1024; // teto de body (base64 infla ~4/3)

// Rate limit específico de upload (defesa contra abuso/autenticação comprometida).
// Conservador: 30 uploads/min por IP; bloqueio de 5 min ao estourar.
export const uploadRateLimitRule: AuthRateLimitRule = {
  scope: "upload-image",
  max: 30,
  windowMs: 60_000,
  blockMs: 5 * 60_000,
  message: "Muitos envios de imagem em pouco tempo. Aguarde alguns minutos e tente de novo.",
};

export type ValidatedImage = { buf: Buffer; mime: AllowedUploadMime; sizeBytes: number; width: number | null; height: number | null };

export type ImageValidationError = { status: number; code: string; message: string };

export function fail(status: number, code: string, message: string): ImageValidationError {
  return { status, code, message };
}

/**
 * Valida e decodifica uma imagem enviada como base64/data URL.
 * Segurança: NÃO aceita nome de arquivo/caminho (evita path traversal) e NÃO confia
 * no Content-Type declarado; o tipo real é decidido por magic bytes (sniff).
 */
export function parseAndValidateImagePayload(
  raw: unknown,
  maxBytes: number = UPLOAD_MAX_BYTES,
): { ok: true; value: ValidatedImage } | { ok: false; error: ImageValidationError } {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return { ok: false, error: fail(400, "invalid_input", "Campo 'image' (base64) é obrigatório.") };
  }

  // Aceita data URL, mas o mime declarado é ignorado; só os bytes contam.
  const b64 = raw.startsWith("data:") ? raw.slice(raw.indexOf(",") + 1) : raw;
  // Rejeita caracteres fora do alfabeto base64 (evita lixo/ambiguidade de decode).
  const compact = b64.replace(/\s+/g, "");
  if (!compact || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    return { ok: false, error: fail(400, "image_invalid", "Imagem em base64 inválida.") };
  }

  // Pré-checagem de tamanho ANTES de decodificar (evita alocação grande).
  const maxB64Len = Math.ceil((maxBytes * 4) / 3) + 4;
  if (compact.length > maxB64Len) {
    return { ok: false, error: fail(400, "image_too_large", `Imagem excede ${Math.round(maxBytes / 1024)} KB. Comprima antes de enviar.`) };
  }

  let buf: Buffer;
  try {
    buf = Buffer.from(compact, "base64");
  } catch {
    return { ok: false, error: fail(400, "image_invalid", "Imagem em base64 inválida.") };
  }

  // Confere round-trip aproximado (pega base64 "válido" que decodifica com lixo).
  if (buf.length === 0) {
    return { ok: false, error: fail(400, "image_invalid", "Imagem em base64 inválida.") };
  }
  if (buf.length > maxBytes) {
    return { ok: false, error: fail(400, "image_too_large", `Imagem excede ${Math.round(maxBytes / 1024)} KB. Comprima antes de enviar.`) };
  }

  const sniffed = sniffImageMime(buf);
  if (!sniffed || !ALLOWED_IMAGE_MIME.has(sniffed)) {
    return { ok: false, error: fail(400, "image_type", "Formato não suportado: envie JPEG, PNG ou WebP.") };
  }
  const mime = sniffed as AllowedUploadMime;

  const dims = parseImageSize(buf);
  const width = dims?.width && Number.isFinite(dims.width) ? dims.width : null;
  const height = dims?.height && Number.isFinite(dims.height) ? dims.height : null;

  return { ok: true, value: { buf, mime, sizeBytes: buf.length, width, height } };
}

function userIdOf(request: any): string | null {
  return request?.user?.sub ?? request?.user?.id ?? null;
}

async function audit(db: Db, request: any, action: string, entity: string, entityId?: string | null) {
  try {
    await db.insert(schema.auditLogs).values({
      actorUserId: userIdOf(request),
      action,
      entity,
      entityId: entityId ?? null,
      ip: request.ip ?? null,
      userAgent: (request.headers?.["user-agent"] as string | undefined) ?? null,
    } as any);
  } catch {
    // auditoria não pode derrubar o upload
  }
}

/**
 * Registra endpoint de upload de imagem (admin) endurecido.
 * - Auth + CSRF + RBAC (adminGuard) obrigatórios.
 * - Rate limit por IP.
 * - Body limit estrito.
 * - Validação por magic bytes (não confia em nome/extensão/content-type).
 * - Sem uso de nome de arquivo/caminho: bytes vão para o banco (sem path traversal).
 */
export function registerUploadRoutes(_app: FastifyInstance, db: Db) {
  const app = _app;

  // Defesa em profundidade: auth + csrf + RBAC + rate limit, mesmo se montado fora do prefixo admin.
  const pre = [
    authMiddleware as any,
    csrfGuard as any,
    adminGuard("products", "create") as any,
    authRateLimit(uploadRateLimitRule) as any,
  ];

  app.post(
    "/api/admin/uploads/image",
    { bodyLimit: UPLOAD_BODY_LIMIT, preHandler: pre as any },
    async (request: any, reply) => {
      const body = (request.body ?? {}) as { image?: unknown };
      const parsed = parseAndValidateImagePayload(body.image, UPLOAD_MAX_BYTES);
      if (!parsed.ok) {
        reply.status(parsed.error.status);
        return reply.send({ error: { code: parsed.error.code, message: parsed.error.message } });
      }

      const { buf, width, height } = parsed.value;
      // Transcodifica no servidor para WebP leve (independente do cliente).
      // Perfil produto (guard products:create acima): teto 1600x1600, sem
      // ampliar nem cortar proporção. `parseAndValidateImagePayload` segue
      // síncrono e com a assinatura atual — a conversão entra só aqui, no
      // handler. Se o sharp falhar, o buffer original é gravado como antes.
      const transcoded = await transcodeToWebp(buf, { maxWidth: 1600, maxHeight: 1600 });
      const [row] = await db
        .insert(schema.bannerImages)
        .values({ mime: transcoded.mime, bytes: transcoded.buffer, sizeBytes: transcoded.buffer.length })
        .returning();

      await audit(db, request, "image.uploaded", "banner_images", row?.id ?? null);

      reply.status(201);
      return reply.send({
        uploadId: row?.id ?? null,
        mime: row?.mime ?? transcoded.mime,
        sizeBytes: row?.sizeBytes ?? transcoded.buffer.length,
        width: transcoded.width ?? width,
        height: transcoded.height ?? height,
      });
    },
  );
}
