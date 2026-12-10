// language: TS, file: apps/api/src/mfa-csrf-pipeline.test.ts, target: vitest
/**
 * Regressão do loop morto no login MFA (2026-12-10): com a sessão expirada
 * por ociosidade, a tela de verificação mostrava "Token CSRF ausente" para
 * sempre. Causa: `registerAuth` nunca era chamado em createServer — a
 * guarda CSRF (preHandler) rodava antes da autenticação de rota e devolvia
 * 403 mesmo com a sessão já inválida, mascarando o 401 real.
 *
 * Cobre o pipeline REAL (createServer + inject): sessão válida aguardando
 * MFA consegue token e passa pela guarda; sessão revogada recebe 401 de
 * sessão, nunca 403 de CSRF.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../index.js";
import { getDb, schema } from "./db/index.js";
import { migrate } from "./db/migrate.js";
import { hashPassword } from "./lib/crypto.js";
import { csrfTokenFor } from "./lib/csrf.js";
import { createSession, ADMIN_SESSION_COOKIE } from "./services/sessions.js";

let app: Awaited<ReturnType<typeof createServer>>;
let pendingUserId = "";
let pendingToken = "";

beforeAll(async () => {
  const db = await getDb();
  await migrate(db);
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `mfa-csrf-${Date.now()}@test.local`,
      passwordHash: await hashPassword("Senha123!"),
      name: "MFA CSRF Pipeline",
      role: "superadmin",
      active: true,
      mfaEnabled: true,
    })
    .returning();
  pendingUserId = user!.id;
  const session = await createSession(db, { userId: user!.id, mfaVerified: false });
  pendingToken = session.token;
  app = await createServer();
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

describe("sessão aguardando MFA no pipeline real", () => {
  it("GET /api/admin/csrf devolve o token da sessão pendente", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/csrf",
      cookies: { [ADMIN_SESSION_COOKIE]: pendingToken },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().token).toBe(csrfTokenFor(pendingToken));
  });

  it("GET /api/admin/mfa/status responde para a sessão pendente", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/mfa/status",
      cookies: { [ADMIN_SESSION_COOKIE]: pendingToken },
    });
    expect(res.statusCode).toBe(200);
  });

  it("POST totp/verify COM token CSRF passa da guarda (400 sem TOTP configurado, nunca 403)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/mfa/totp/verify",
      cookies: { [ADMIN_SESSION_COOKIE]: pendingToken },
      headers: { "x-csrf-token": csrfTokenFor(pendingToken) },
      payload: { code: "000000" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain("mfa_not_enabled");
  });

  it("POST totp/verify SEM token continua barrado pela guarda CSRF (403)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/mfa/totp/verify",
      cookies: { [ADMIN_SESSION_COOKIE]: pendingToken },
      payload: { code: "000000" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.body).toContain("Token CSRF ausente");
  });
});

describe("sessão revogada/expirada não se disfarça de erro CSRF", () => {
  it("GET csrf 401 e POST verify 401 de sessão (nunca 403 CSRF)", async () => {
    const db = await getDb();
    const sess = await createSession(db, { userId: pendingUserId, mfaVerified: false });
    await db
      .update(schema.sessions)
      .set({ revokedAt: new Date() })
      .where(eq(schema.sessions.id, sess.id));

    const get = await app.inject({
      method: "GET",
      url: "/api/admin/csrf",
      cookies: { [ADMIN_SESSION_COOKIE]: sess.token },
    });
    expect(get.statusCode).toBe(401);

    const post = await app.inject({
      method: "POST",
      url: "/api/admin/mfa/totp/verify",
      cookies: { [ADMIN_SESSION_COOKIE]: sess.token },
      payload: { code: "000000" },
    });
    expect(post.statusCode).toBe(401);
    expect(post.body).not.toContain("Token CSRF ausente");
  });
});
