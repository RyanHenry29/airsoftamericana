// language: TS, file: apps/api/src/routes/banners.test.ts, target: vitest
// Regressão do hero: o admin enviava imageUploadId, a API ignorava o campo,
// o banner nascia "sem foto" e a loja inventava uma imagem de produto.
import { describe, it, expect, beforeAll } from "vitest";
import fastify from "fastify";
import cookie from "@fastify/cookie";
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import { hashPassword } from "../lib/crypto.js";
import { createSession } from "../services/sessions.js";
import { csrfGuard, csrfTokenForSession } from "../lib/csrf.js";
import { authMiddleware } from "../middleware/auth.js";
import { registerAdminRoutes } from "./admin.js";

let db: any;
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
// PNG 1x1 transparente — magic bytes válidos para o sniff da API.
const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

async function makeAuthed(role: string) {
  const email = `bnr-${role}-${RUN}-${Math.random().toString(36).slice(2)}@t.local`;
  const [u] = await db
    .insert(schema.users)
    .values({ email, passwordHash: await hashPassword("Senha123!"), name: role, role, active: true, mfaEnabled: true })
    .returning();
  const s = await createSession(db, { userId: u.id, mfaVerified: true });
  return { userId: u.id, token: s.token, csrf: csrfTokenForSession(s.id) };
}

async function buildAppAdmin() {
  const app = fastify({ bodyLimit: 4 * 1024 * 1024 });
  await app.register(cookie);
  app.decorate("db", db);
  app.addHook("preHandler", async (req) => {
    if (req.url.startsWith("/api/admin")) await authMiddleware(req as any);
  });
  app.addHook("preHandler", csrfGuard);
  registerAdminRoutes(app, db);
  await app.ready();
  return app;
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

describe("banners — imagem do hero é obrigatória e persiste", () => {
  it("hero sem imagem é recusado (400 image_required)", async () => {
    const app = await buildAppAdmin();
    const sa = await makeAuthed("superadmin");
    const res = await app.inject({
      method: "POST", url: "/api/admin/banners",
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { title: `Sem foto ${RUN}`, kind: "hero", active: true, position: 99 },
    });
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json().error.code).toBe("image_required");
    await app.close();
  });

  it("upload → criar hero com imageUploadId persiste e a arte é servida", async () => {
    const app = await buildAppAdmin();
    const sa = await makeAuthed("superadmin");
    const up = await app.inject({
      method: "POST", url: "/api/admin/banners/upload",
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { image: PNG_1X1 },
    });
    expect(up.statusCode, up.body).toBe(201);
    const uploadId = up.json().uploadId;
    expect(uploadId).toBeTruthy();
    // O upload devolve o tamanho real lido do cabeçalho do arquivo.
    expect(up.json().width).toBe(1);
    expect(up.json().height).toBe(1);

    const created = await app.inject({
      method: "POST", url: "/api/admin/banners",
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { title: `Hero ${RUN}`, kind: "hero", imageUploadId: uploadId, imageAlt: "Promoção de rifles em destaque", link: "/catalogo", active: true, position: 98 },
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json().banner.imageUploadId).toBe(uploadId);
    expect(created.json().banner.imageAlt).toBe("Promoção de rifles em destaque");

    const [row] = await db.select().from(schema.banners).where(eq(schema.banners.id, created.json().banner.id));
    expect(row.imageUploadId).toBe(uploadId);

    // A loja pública busca a arte direto — sem sessão.
    const served = await app.inject({ method: "GET", url: `/api/banners/image/${uploadId}` });
    expect(served.statusCode, served.body).toBe(200);
    expect(served.headers["content-type"]).toContain("image/png");
    expect(served.rawPayload.length).toBeGreaterThan(0);

    const missing = await app.inject({ method: "GET", url: `/api/banners/image/00000000-0000-0000-0000-000000000000` });
    expect(missing.statusCode).toBe(404);
    await app.close();
  });

  it("modo de exibição, foco e tamanho persistem (com clamp) no criar e no PATCH", async () => {
    const app = await buildAppAdmin();
    const sa = await makeAuthed("superadmin");
    const up = await app.inject({
      method: "POST", url: "/api/admin/banners/upload",
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { image: PNG_1X1 },
    });
    const created = await app.inject({
      method: "POST", url: "/api/admin/banners",
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: {
        title: `Hero palco ${RUN}`, kind: "hero", imageUploadId: up.json().uploadId,
        imageAlt: "Banner de teste do palco", active: true, position: 93,
        fit: "cover", focalX: 140, focalY: -5, imageWidth: 1920, imageHeight: 720,
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json().banner.fit).toBe("cover");
    expect(created.json().banner.focalX).toBe(100);
    expect(created.json().banner.focalY).toBe(0);
    expect(created.json().banner.imageWidth).toBe(1920);
    expect(created.json().banner.imageHeight).toBe(720);

    const id = created.json().banner.id;
    const patched = await app.inject({
      method: "PATCH", url: `/api/admin/banners/${id}`,
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { fit: "contain", focalX: 20, focalY: 80 },
    });
    expect(patched.statusCode, patched.body).toBe(200);
    const [row] = await db.select().from(schema.banners).where(eq(schema.banners.id, id));
    expect(row.fit).toBe("contain");
    expect(row.focalX).toBe(20);
    expect(row.focalY).toBe(80);
    await app.close();
  });

  it("textInImage nasce true por padrão, aceita false no criar e alterna no PATCH", async () => {
    const app = await buildAppAdmin();
    const sa = await makeAuthed("superadmin");
    const up = await app.inject({
      method: "POST", url: "/api/admin/banners/upload",
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { image: PNG_1X1 },
    });
    // Omitido no criar: padrão true (a loja não sobrepõe texto na arte).
    const created = await app.inject({
      method: "POST", url: "/api/admin/banners",
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: {
        title: `Hero texto ${RUN}`, kind: "hero", imageUploadId: up.json().uploadId,
        imageAlt: "Banner de teste de texto na arte", active: true, position: 94,
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json().banner.textInImage).toBe(true);

    const id = created.json().banner.id;
    const off = await app.inject({
      method: "PATCH", url: `/api/admin/banners/${id}`,
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { textInImage: false },
    });
    expect(off.statusCode, off.body).toBe(200);
    expect(off.json().banner.textInImage).toBe(false);
    const [rowOff] = await db.select().from(schema.banners).where(eq(schema.banners.id, id));
    expect(rowOff.textInImage).toBe(false);

    // PATCH sem o campo preserva o valor atual.
    const keep = await app.inject({
      method: "PATCH", url: `/api/admin/banners/${id}`,
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { title: `Hero texto ${RUN} editado` },
    });
    expect(keep.statusCode, keep.body).toBe(200);
    const [rowKeep] = await db.select().from(schema.banners).where(eq(schema.banners.id, id));
    expect(rowKeep.textInImage).toBe(false);

    const on = await app.inject({
      method: "PATCH", url: `/api/admin/banners/${id}`,
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { textInImage: true },
    });
    expect(on.statusCode, on.body).toBe(200);
    const [rowOn] = await db.select().from(schema.banners).where(eq(schema.banners.id, id));
    expect(rowOn.textInImage).toBe(true);
    await app.close();
  });

  it("PATCH que remove a imagem de um hero ativo é recusado e não altera a linha", async () => {
    const app = await buildAppAdmin();
    const sa = await makeAuthed("superadmin");
    const up = await app.inject({
      method: "POST", url: "/api/admin/banners/upload",
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { image: PNG_1X1 },
    });
    const uploadId = up.json().uploadId;
    const created = await app.inject({
      method: "POST", url: "/api/admin/banners",
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { title: `Hero patch ${RUN}`, kind: "hero", imageUploadId: uploadId, imageAlt: "Banner de teste", active: true, position: 97 },
    });
    const id = created.json().banner.id;
    const patched = await app.inject({
      method: "PATCH", url: `/api/admin/banners/${id}`,
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { imageUploadId: null, imageDesktop: null },
    });
    expect(patched.statusCode, patched.body).toBe(400);
    const [row] = await db.select().from(schema.banners).where(eq(schema.banners.id, id));
    expect(row.imageUploadId).toBe(uploadId);
    await app.close();
  });

  it("imagem sem texto alternativo é recusada (400 alt_required)", async () => {
    const app = await buildAppAdmin();
    const sa = await makeAuthed("superadmin");
    const up = await app.inject({
      method: "POST", url: "/api/admin/banners/upload",
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { image: PNG_1X1 },
    });
    const res = await app.inject({
      method: "POST", url: "/api/admin/banners",
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { title: `Sem alt ${RUN}`, kind: "hero", imageUploadId: up.json().uploadId, active: true, position: 95 },
    });
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json().error.code).toBe("alt_required");
    await app.close();
  });

  it("upload de SVG é recusado pelo servidor (400 image_type) — validação por magic bytes, não pelo navegador", async () => {
    const app = await buildAppAdmin();
    const sa = await makeAuthed("superadmin");
    const svgB64 = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><rect width='1' height='1'/></svg>").toString("base64");
    const res = await app.inject({
      method: "POST", url: "/api/admin/banners/upload",
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { image: svgB64 },
    });
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json().error.code).toBe("image_type");
    await app.close();
  });

  it("endpoint público serve só upload vinculado; órfão, SVG e id inválido viram 404", async () => {
    const app = await buildAppAdmin();
    const sa = await makeAuthed("superadmin");
    const up = await app.inject({
      method: "POST", url: "/api/admin/banners/upload",
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { image: PNG_1X1 },
    });
    const orphanId = up.json().uploadId;
    const orphan = await app.inject({ method: "GET", url: `/api/banners/image/${orphanId}` });
    expect(orphan.statusCode).toBe(404);

    const invalid = await app.inject({ method: "GET", url: `/api/banners/image/nao-e-uuid` });
    expect(invalid.statusCode).toBe(404);

    // SVG semeado direto no banco (o upload nunca aceitaria): vinculado, mas mime fora da lista.
    const [svg] = await db.insert(schema.bannerImages).values({ mime: "image/svg+xml", bytes: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), sizeBytes: 10 } as any).returning();
    await db.insert(schema.banners).values({ title: `svg ${RUN}`, kind: "hero", imageUploadId: svg.id, imageAlt: "svg", active: true, position: 94 } as any);
    const svgRes = await app.inject({ method: "GET", url: `/api/banners/image/${svg.id}` });
    expect(svgRes.statusCode).toBe(404);
    await app.close();
  });

  it("link perigoso (javascript:) é recusado", async () => {
    const app = await buildAppAdmin();
    const sa = await makeAuthed("superadmin");
    const up = await app.inject({
      method: "POST", url: "/api/admin/banners/upload",
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { image: PNG_1X1 },
    });
    const res = await app.inject({
      method: "POST", url: "/api/admin/banners",
      cookies: { aa_session: sa.token }, headers: { "x-csrf-token": sa.csrf },
      payload: { title: `Hero link ${RUN}`, kind: "hero", imageUploadId: up.json().uploadId, imageAlt: "Banner de teste", link: "javascript:alert(1)", active: true, position: 96 },
    });
    expect(res.statusCode, res.body).toBe(400);
    await app.close();
  });
});
