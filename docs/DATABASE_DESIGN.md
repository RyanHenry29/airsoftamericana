# Design de banco (resumo)

Implementação completa: `apps/api/src/db/schema.ts` (Drizzle Postgres). Em dev usa PGlite local (`data/airsoft.db`); em produção `DATABASE_URL` aponta para Postgres.

## Entidades principais
Fonte única: `apps/api/src/db/schema.ts` — ~60 tabelas (exports `export const … = pgTable(...)`; conferido: 60, de `users` a `aiDrafts`). Não manter lista paralela aqui: consultar o schema (inclui a idempotência de `payment_events` por `unique(provider, eventId)` e as credenciais cifradas de `gateway_configs`).

## Regras
- FKs e unique constraints em identificadores; índices em `status`, `customerId`, `createdAt`, `respondBy`, `volumeDay`.
- Financeiro sempre em centavos (integer).
- Append-only **por tabela, com enforcement diferente**: `audit_logs` é append-only reforçado (trigger `BEFORE UPDATE/DELETE` na migração + gate de produção que recusa subir se o usuário do banco tiver UPDATE/DELETE); `payment_events` **não** é append-only estrito — além do insert idempotente, os workers atualizam `attempts`/`lastAttemptAt`/`lastError`, `deadLetter`, lease e `processedAt`; `order_status_history` e `inventory_movements` são tratadas como histórico append-only por uso (só insert/select no código, sem trigger dedicada).
- `inventory`: `physical` e `reserved` com CHECK `>= 0` aplicado na migração; `disponível = physical − reserved`.

## Migração
`npm run db:generate` (drizzle-kit) gera SQL; `db/migrate.ts` aplica em PGlite ou Postgres. `db/seed.ts` cria admin inicial (impresso no console), categorias, produtos/variants/estoque, regras de fraude padrão e gateway sandbox como default.
