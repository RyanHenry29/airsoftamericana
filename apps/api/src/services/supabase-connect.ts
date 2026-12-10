// language: TS, file: apps/api/src/services/supabase-connect.ts, target: Fastify 5 + @vercel/connect
/**
 * Acesso ao Supabase Storage via Vercel Connect (connector
 * `supabase/airsoft-americana`, anexado aos projetos na Vercel): token
 * curto e escopado por sujeito — a API de produção NÃO precisa de
 * SUPABASE_SERVICE_ROLE_KEY permanente no ambiente.
 *
 * Cascata (fail-safe, nunca derruba o fluxo):
 *  1. getToken do Connect (runtime Vercel) com escopos mínimos de storage;
 *  2. SUPABASE_SERVICE_ROLE_KEY do ambiente (dev local/scripts);
 *  3. null → o chamador decide (upload novo responde 503 rotulado).
 */
import { getToken } from "@vercel/connect";
import { randomUUID } from "node:crypto";
import { config } from "../config.js";

const CONNECTOR = "supabase/airsoft-americana";
const BUCKET = "produtos";

export async function supabaseAccessToken(subjectUserId?: string): Promise<string | null> {
  try {
    const token = await getToken(CONNECTOR, {
      subject: subjectUserId ? { type: "user", id: subjectUserId } : { type: "user", id: "system" },
      scopes: ["storage:read", "storage:write"],
    });
    if (token) return token;
  } catch {
    // Fora do runtime Vercel (dev/teste) o Connect não existe — cai pro env.
  }
  const envKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  return envKey || null;
}

export interface StorageUploadResult {
  url: string;
  path: string;
  via: "connect" | "service-role";
}

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/**
 * Sobe a imagem para o bucket e devolve a URL pública. Lança em falha de
 * configuração/HTTP — o chamador decide fallback ou erro rotulado.
 */
export async function uploadProductImageToStorage(input: {
  buf: Buffer;
  mime: string;
  userId?: string;
}): Promise<StorageUploadResult> {
  const token = await supabaseAccessToken(input.userId);
  if (!token) {
    throw new Error("storage_not_configured: sem token do Connect nem SUPABASE_SERVICE_ROLE_KEY");
  }
  const ext = EXT_BY_MIME[input.mime] ?? "jpg";
  const path = `admin/${randomUUID()}.${ext}`;
  const base = (config.SUPABASE_URL ?? "").replace(/\/$/, "");
  if (!base) throw new Error("storage_not_configured: SUPABASE_URL ausente");
  const res = await fetch(`${base}/storage/v1/object/${BUCKET}/${path}`, {
    method: "POST",
    headers: {
      apikey: token,
      authorization: `Bearer ${token}`,
      "content-type": input.mime,
      "x-upsert": "true",
    },
    body: new Uint8Array(input.buf),
  });
  if (!res.ok) {
    throw new Error(`storage_upload_failed: HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
  }
  return {
    url: `${base}/storage/v1/object/public/${BUCKET}/${path}`,
    path,
    via: token === (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim() && token ? "service-role" : "connect",
  };
}
