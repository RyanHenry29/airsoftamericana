# Arquitetura — Airsoft Americana

## Visão geral
Monólito modular em npm workspaces: `packages/shared` (domínio) + `apps/api` (Fastify/Drizzle) + `apps/store` + `apps/admin` (Next.js 16). Sem Docker/Redis obrigatório: PGlite local em dev, Postgres via `DATABASE_URL` em produção.

## Camadas (api)
- `domain` (shared): status machines, schemas zod — puro, sem IO.
- `application/services`: casos de uso (`inventory`, `orders`, `fraud`, `checkout`, `coupons`, `shipping`, `chargebacks`, `metrics`).
- `infrastructure`: `db` (Drizzle schema/index), `services/payments/*` (adapters), `lib` (crypto/audit/errors), `middleware/auth`.
- `presentation`: `routes/*` (fastify) — validação sempre via zod antes do serviço.

## Banco (resumo)
~60 tabelas — fonte única `apps/api/src/db/schema.ts` (exports `pgTable`: 60 conferidos, de `users` em `schema.ts:93` a `aiDrafts` em `schema.ts:1147`); não manter lista paralela de tabelas neste doc. Valores em centavos; para a qualificação de append-only por tabela, ver `docs/DATABASE_DESIGN.md`.

## Regras que nunca mudam
1. Preço/desconto/frete/total recalculados no servidor.
2. `disponível = físico − reservado` com `SELECT ... FOR UPDATE` na reserva.
3. Transição de pedido só via `canTransition`; inválida = 409.
4. Webhook: assinatura HMAC + idempotência por `(provider, eventId)`.
5. Sem PAN/CVV no banco. Credenciais de gateway cifradas AES-256-GCM.
6. Toda mutação de admin grava `auditLogs`.

## Ambiente
- Dev: PGlite em `data/airsoft.db`.
- Prod: Postgres (`DATABASE_URL`), `JWT_SECRET` e `GATEWAY_SECRETS_KEY` obrigatórios.
- Logs: pino JSON; `correlation_id` por request; health `GET /healthz`.
