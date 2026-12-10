// language: TS, file: apps/api/src/services/questions.test.ts, target: vitest + PGlite
// PDP-08: qualquer cliente logado pergunta (sem exigir compra); nasce pendente,
// só "aprovado" é público; aprovar com resposta grava a resposta da loja.
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import crypto from "node:crypto";
import { getDb, schema } from "../db/index.js";
import { migrate } from "../db/migrate.js";
import { hashPassword } from "../lib/crypto.js";
import { createQuestion, listApprovedQuestions, moderateQuestion } from "./questions.js";

let db: any;
const RUN = `${Date.now()}`;

async function clearTables() {
  await db.execute(`DELETE FROM "product_questions"`).catch(() => {});
  await db.execute(`DELETE FROM "product_images"`).catch(() => {});
  await db.execute(`DELETE FROM "product_specs"`).catch(() => {});
  await db.execute(`DELETE FROM "related_products"`).catch(() => {});
  await db.execute(`DELETE FROM "product_variants"`).catch(() => {});
  await db.execute(`DELETE FROM "products"`).catch(() => {});
  await db.execute(`DELETE FROM "customers"`).catch(() => {});
  await db.execute(`DELETE FROM "categories"`).catch(() => {});
}

async function seed() {
  const [cat] = await db
    .insert(schema.categories)
    .values({ name: `Cat Pergunta ${RUN}`, slug: `cat-pergunta-${RUN}-${crypto.randomUUID().slice(0, 6)}`, ageRestricted: false, active: true })
    .returning();
  const [prod] = await db
    .insert(schema.products)
    .values({ name: "Produto Perguntável", slug: `prod-pergunta-${RUN}-${crypto.randomUUID().slice(0, 6)}`, categoryId: cat.id, published: true, condicao: "novo" })
    .returning();
  const [customer] = await db
    .insert(schema.customers)
    .values({ name: "João Comprador", email: `asker-${RUN}-${crypto.randomUUID().slice(0, 6)}@t.local` })
    .returning();
  const [admin] = await db
    .insert(schema.users)
    .values({
      email: `qa-admin-${RUN}-${crypto.randomUUID().slice(0, 6)}@t.local`,
      passwordHash: await hashPassword("Senha123!"),
      name: "Equipe Loja",
      role: "superadmin",
      active: true,
      mfaEnabled: true,
    })
    .returning();
  return { prod, customer, admin };
}

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
});

describe("perguntas e respostas (PDP-08)", () => {
  beforeEach(async () => {
    await clearTables();
  });

  it("nasce pendente e não aparece na lista pública", async () => {
    const { prod, customer } = await seed();
    const created = await createQuestion(db, {
      productId: prod.id,
      customerId: customer.id,
      question: "A bateria vem inclusa?",
    });
    expect(created.status).toBe("pendente");
    expect(await listApprovedQuestions(db, prod.id)).toEqual([]);
  });

  it("aprovada com resposta aparece com primeiro nome e resposta da loja", async () => {
    const { prod, customer, admin } = await seed();
    const created = await createQuestion(db, {
      productId: prod.id,
      customerId: customer.id,
      question: "Qual a autonomia com a bateria padrão?",
    });
    const moderated = await moderateQuestion(db, {
      id: created.id,
      status: "aprovado",
      answer: "Cerca de 6 a 8 horas de jogo contínuo.",
      adminUserId: admin.id,
    });
    expect(moderated.answer).toContain("6 a 8 horas");
    expect(moderated.answeredBy).toBe(admin.id);
    expect(moderated.answeredAt).toBeTruthy();

    const list = await listApprovedQuestions(db, prod.id);
    expect(list).toHaveLength(1);
    expect(list[0]!.customerName).toBe("João");
    expect(list[0]!.answer).toContain("6 a 8 horas");
  });

  it("aprovada sem resposta aparece com answer null; rejeitada some", async () => {
    const { prod, customer, admin } = await seed();
    const first = await createQuestion(db, { productId: prod.id, customerId: customer.id, question: "Tem garantia de 1 ano?" });
    const second = await createQuestion(db, { productId: prod.id, customerId: customer.id, question: "Promoção relâmpago hoje?" });
    await moderateQuestion(db, { id: first.id, status: "aprovado", adminUserId: admin.id });
    await moderateQuestion(db, { id: second.id, status: "rejeitado", adminUserId: admin.id });

    const list = await listApprovedQuestions(db, prod.id);
    expect(list).toHaveLength(1);
    expect(list[0]!.question).toContain("garantia");
    expect(list[0]!.answer).toBeNull();
  });

  it("pergunta curta demais é recusada", async () => {
    const { prod, customer } = await seed();
    await expect(
      createQuestion(db, { productId: prod.id, customerId: customer.id, question: "oi" }),
    ).rejects.toMatchObject({ code: "question_too_short" });
  });
});
