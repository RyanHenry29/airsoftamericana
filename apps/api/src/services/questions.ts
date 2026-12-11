// language: TS, file: apps/api/src/services/questions.ts, target: Fastify 5 + drizzle
// Perguntas e respostas (PDP-08): cliente logado pergunta (não exige compra —
// pergunta é pré-compra); nasce pendente e só "aprovado" aparece na loja,
// com a resposta da equipe quando moderada com resposta.
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { schema } from "../db/index.js";
import { badRequest, notFound } from "../lib/errors.js";
import { decodeHtmlEntities } from "@airsoft/shared";

export interface PublicQuestion {
  id: string;
  question: string;
  answer: string | null;
  customerName: string;
  customerId: string;
  createdAt: Date;
  answeredAt: Date | null;
}

function firstName(full: string): string {
  return decodeHtmlEntities(full).trim().split(/\s+/)[0] ?? "Cliente";
}

export async function listApprovedQuestions(db: Db, productId: string): Promise<PublicQuestion[]> {
  const rows = await db
    .select({
      id: schema.productQuestions.id,
      question: schema.productQuestions.question,
      answer: schema.productQuestions.answer,
      createdAt: schema.productQuestions.createdAt,
      answeredAt: schema.productQuestions.answeredAt,
      customerName: schema.customers.name,
      customerId: schema.productQuestions.customerId,
    })
    .from(schema.productQuestions)
    .innerJoin(schema.customers, eq(schema.customers.id, schema.productQuestions.customerId))
    .where(and(eq(schema.productQuestions.productId, productId), eq(schema.productQuestions.status, "aprovado")))
    .orderBy(asc(schema.productQuestions.createdAt))
    .limit(50);
  return rows.map((r) => ({
    id: r.id,
    question: decodeHtmlEntities(r.question),
    answer: r.answer ? decodeHtmlEntities(r.answer) : null,
    customerName: firstName(r.customerName),
    customerId: r.customerId,
    createdAt: r.createdAt,
    answeredAt: r.answeredAt,
  }));
}

export async function createQuestion(
  db: Db,
  input: { productId: string; customerId: string; question: string },
) {
  const question = input.question.trim();
  if (question.length < 3) throw badRequest("question_too_short", "Escreva sua pergunta com um pouco mais de detalhe.");
  if (question.length > 500) throw badRequest("question_too_long", "A pergunta cabe em até 500 caracteres.");

  const [created] = await db
    .insert(schema.productQuestions)
    .values({
      productId: input.productId,
      customerId: input.customerId,
      question,
      status: "pendente",
    })
    .returning();
  return created!;
}

/** Moderação com resposta: define status, grava a resposta da loja e auditoria fica no chamador de rota. */
export async function moderateQuestion(
  db: Db,
  input: { id: string; status: "aprovado" | "rejeitado"; answer?: string | null; adminUserId: string },
) {
  const answer = input.answer?.trim() ? input.answer.trim().slice(0, 2000) : null;
  if (input.status === "aprovado" && answer !== null && answer.length < 1) {
    throw badRequest("answer_empty", "A resposta está vazia.");
  }
  const [row] = await db
    .update(schema.productQuestions)
    .set({
      status: input.status,
      moderatedAt: new Date(),
      moderatedBy: input.adminUserId,
      ...(answer !== null
        ? { answer, answeredBy: input.adminUserId, answeredAt: new Date() }
        : {}),
    })
    .where(eq(schema.productQuestions.id, input.id))
    .returning();
  if (!row) throw notFound("Pergunta não encontrada");
  return row;
}
