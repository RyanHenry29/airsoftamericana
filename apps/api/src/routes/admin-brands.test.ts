// language: TS, file: apps/api/src/routes/admin-brands.test.ts, target: vitest
/**
 * Regressão PEND-04 — marcas: slug/nome acima de 80 caracteres.
 *
 * brands.name e brands.slug são varchar(80) no banco. A rota de escrita não
 * validava tamanho: um slug de 81+ caracteres chegava ao Postgres e voltava
 * como 22001 (value too long), exposto como HTTP 500. Agora a API responde
 * 400 antes de tocar o banco.
 */
import { describe, it, expect, beforeAll } from "vitest";
import fastify from "fastify";
import cookie from "@fastify/cookie";
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { schema } from "../db/index.js";
import { hashPassword } from "../lib/crypto.js";
import { createSession, ADMIN_SESSION_COOKIE } from "../services/sessions.js";
import { registerAdminRoutes } from "./admin.js";

let db: any;

async function makeApp() {
  const app = fastify();
  await app.register(cookie);
  app.decorate("db", db);
  registerAdminRoutes(app, db);
  await app.ready();
  return app;
}

async function makeSuperadmin() {
  const [u] = await db
    .insert(schema.users)
    .values({
      email: `brand-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`,
      passwordHash: await hashPassword("Senha123!"),
      name: "Teste",
      role: "superadmin",
      active: true,
      mfaEnabled: true,
    })
    .returning();
  const session = await createSession(db, { userId: u.id, mfaVerified: true });
  return { user: u, session };
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

describe("marcas — limite de tamanho dos campos", () => {
  it("slug acima de 80 caracteres responde 400 (não 500 do Postgres)", async () => {
    const app = await makeApp();
    const { session } = await makeSuperadmin();
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/brands",
      cookies: { [ADMIN_SESSION_COOKIE]: session.token },
      payload: { name: "Marca longa", slug: "a".repeat(120) },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("invalid_input");
    await app.close();
  });

  it("nome acima de 80 caracteres responde 400", async () => {
    const app = await makeApp();
    const { session } = await makeSuperadmin();
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/brands",
      cookies: { [ADMIN_SESSION_COOKIE]: session.token },
      payload: { name: "n".repeat(120), slug: "marca-valida" },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });

  it("PATCH com slug longo responde 400 e não grava", async () => {
    const app = await makeApp();
    const { session } = await makeSuperadmin();
    const slug = `marca-${Date.now()}`;
    const created = await app.inject({
      method: "POST",
      url: "/api/admin/brands",
      cookies: { [ADMIN_SESSION_COOKIE]: session.token },
      payload: { name: "Marca ok", slug },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().brand.id;

    const res = await app.inject({
      method: "PATCH",
      url: `/api/admin/brands/${id}`,
      cookies: { [ADMIN_SESSION_COOKIE]: session.token },
      payload: { slug: "b".repeat(120) },
    });
    expect(res.statusCode).toBe(400);

    const [row] = await db.select().from(schema.brands).where(eq(schema.brands.id, id));
    expect(row.slug).toBe(slug);
    await app.close();
  });

  it("marca válida é criada (caminho feliz preservado)", async () => {
    const app = await makeApp();
    const { session } = await makeSuperadmin();
    const slug = `marca-ok-${Date.now()}`;
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/brands",
      cookies: { [ADMIN_SESSION_COOKIE]: session.token },
      payload: { name: "Marca válida", slug },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().brand.slug).toBe(slug);
    await app.close();
  });
});
