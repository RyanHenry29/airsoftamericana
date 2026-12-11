# CLAUDE.md

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

---

# Projeto Airsoft Americana (seção local)

Stack real: loja/admin Next.js 16 (`apps/store` :3000, `apps/admin` :3001), API Fastify 5
(`apps/api` :4000, PGlite local / Supabase em produção), `packages/shared` (domínio).
Fonte das regras: `docs/REGRAS-ECOMMERCE.md` (IDs CAT/PRE/PAG/... — citar nos prompts);
regras duras do repo em `AGENTS.md` (centavos inteiros, servidor recalcula preço/frete,
zero dado inventado, sem gradiente/card genérico na UI — ver skill
`design-comercial-profissional`).

Gate antes de fechar mudança de código:
`npm run typecheck` (4 projetos) + testes tocados + `npm run verify` para mudanças amplas.
Migrations: nova tabela/coluna exige migration numerada **e** bump da revisão do passo de
código no ledger (`src/db/migration-revisions.test.ts` guarda isso; bancos existentes
precisam do UPDATE de ledger documentado no relatório de encerramento).

Dev local: API sobe com `DATABASE_URL=""` em `apps/api` (`npx tsx src/cli.ts`); e2e completo
em `scripts/windows/e2e-full.cmd`. Credenciais reais (gateways, Resend, Melhor Envio) só do
cliente, via painel/env — nunca em arquivo versionado. Memória entre sessões: plugin
`claude-smart` (OpenCode) persiste preferências/skills aprendidas das correções.
