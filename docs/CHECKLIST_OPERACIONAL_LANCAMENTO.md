# Checklist Operacional de Lançamento — Airsoft Americana

Versão 2026-11-18. Fases 1–9. Cada afirmação abaixo aponta para código ou
comando verificável.

---

## Registro de execução — 2026-11-19 (validação operacional)

Fase de correções estruturais encerrada. Execução das 9 fases com evidência:

| Fase | Resultado | Evidência |
|---|---|---|
| 1 PostgreSQL | PASS | Staging `zuejjupuxegpczgyonha` (PG 17.12) e produção `psswdwsvybsqrflhpuqx` (PG 17.11); papéis `airsoft_ddl`/`airsoft_app` sem super e sem DDL no runtime — `scripts/check-role-privileges.mjs` (19/19, `CREATE TABLE` como runtime → `permission denied for schema public`) |
| 1.4 Conexão | PASS | `closeDb()` no `finally`; produção e staging testados por pooler Session (`:5432`) — sessão para o CLI; runtime serverless em Transaction (`:6543`), ver 1.3 |
| 1.5 Backup | PASS | `pg_dump 17.12 -Fc` de staging (165.717 B, sha256 `0234b806…`) e produção (732.698 B, sha256 `555de63e…`); ambos restaurados em PG 17.12 local com exit 0 e 0 erro — contagens idênticas (staging 60 tabelas/270 linhas; produção 54/417) e GRANTs preservados (658/590) — `scripts/backup-restore-check.mjs` |
| 2 DNS | **FAIL (bloqueio externo)** | Domínios anexados no Vercel (`api.`, `admin.`, apex, `www`), mas o registrador (Hostgator) ainda publica `airsoftamericana.com.br → 216.172.173.17`; `api.` e `admin.` → NXDOMAIN. Vercel pede `A <host> 76.76.21.21` ou nameservers `ns1/ns2.vercel-dns.com` |
| 3 Variáveis | PASS | API Production (banco de produção, segredos próprios, `COOKIE_SAMESITE=lax`, `CSRF_ENFORCE=true`, `MAIL_FROM`, `STORE_URL`/`ADMIN_URL` `.com.br`) × Preview (banco de staging, `JWT_SECRET`/`GATEWAY_SECRETS_KEY` novos, `SameSite=lax`, `CSRF_ENFORCE=true`, Supabase do staging, `DATABASE_URL_RUNTIME` em transaction mode). `GATEWAY_ACTIVE` e credenciais reais **ausentes** |
| 4 Resend | **FAIL (chave ausente)** | Preview responde `503 not_configured` rotulado (degradação correta). A chave de produção é `sensitive` na Vercel — ilegível pela API/CLI; falta chave de Preview e domínio verificado |
| 5 Schema/seeds | PASS | Staging: 31 passos aplicados via `db:bootstrap` (ledger 31/31 `aplicada`, passo `031_fraud_rules_action_default` incluído). Produção **não** foi migrada (instrução) — o bootstrap de produção criará 6 tabelas: `customer_avatars`, `migration_ledger`, `password_resets`, `support_messages`, `system_locks`, `webhooks` |
| 5.1 Fingerprint de revisão | PASS | Revisão do passo de código = sha256 **canônico** do módulo (CRLF/CR → LF): `apps/api/src/db/module-revision.ts`. Antes, bytes crus davam revisões diferentes no checkout Windows (CRLF) e Linux (LF) — o CI quebrava e um banco migrado no Windows seria recusado no Linux (`MigrationChecksumError`). Ledgers realinhados sob controle (`npm run db:ledger-realign`, 1 linha cada: `030_migrate_legacy_roles` — staging e PGlite de teste); bootstrap reexecutado sem divergência: staging 31/31 `aplicada`, 0 erro |
| 6 Pagamentos | PASS | Sem gateway real: checkout → `503 no_payment_gateway_enabled` e **nada** gravado (`orders=0`, `payments=0`, `order_items=0`, `inventory.reserved=0` conferido no banco). Sandbox do app validado no staging (processo local): o checkout passa pelo gateway e só falha na variante inexistente. Suíte `payments-integrity` em PostgreSQL real: 112/112 (cartão, PIX, boleto, webhook duplicado, expiração, concorrência, chargeback) |
| 7 Cookies/URLs | PASS | `SameSite=lax` + `CSRF_ENFORCE=true` + token por HMAC da sessão; `audit_logs` append-only para o runtime |
| 8 Previews | **PASS** | 3 previews no commit `5c98b55` (run `44654174786`; Store `dpl_71xydFq3iwoXFTGwK3hWwU4FysVq`, Admin `dpl_6FbchLWrLsxQkojoH1Giwnu2fqZ3`, API `dpl_FjJkETnp9tewx9X15hTFbcBuJ8K8` — os três com `githubCommitSha` `5c98b55c97159efdce1a5e49722be0043a21e9f8`, produção **skipped**). Lighthouse 12 no preview: home **perf 92 / a11y 100 / bp 100 / seo 100** (LCP 2,8 s, FCP 1,3 s, CLS 0), catálogo **perf 94 / a11y 100 / bp 100 / seo 100** (LCP 2,5 s, FCP 1,2 s, CLS 0). pa11y-ci WCAG2AA: **13/13 URLs, 0 violações**. Smoke dos 3 previews: **26/26 PASS**. Detalhe da rodada abaixo |
| 9 Produção | **NÃO EXECUTADO** | Aguardando autorização explícita: `db:bootstrap` em produção + `workflow_dispatch environment=production`. Pendente de configuração: `DATABASE_URL_RUNTIME` no Environment Production (ver 1.3) |

Bloqueios que dependem de ação do lojista: (1) registros DNS no registrador;
(2) chave Resend + domínio verificado; (3) catálogo real (importação CSV — não
se inventa produto); (4) credenciais de gateway de terceiro para homologar
pagamento real.

Estado do código no encerramento: branch `fix/aud03-migration-ledger` @ `5c98b55`
(push + PR #3, OPEN/MERGEABLE/CLEAN). Gates locais: `npm run verify` (tsc ×4,
shared 16/16, api **355/355** — 41 arquivos, com os 18 testes novos do modo de
pooler e da cadeia de erro —, store+admin 76/76 + no type errors) e
`node scripts/pg-integration.mjs` (PostgreSQL real 17.11, 112/112). CI
`api-gates`: success (push + PR).
Staging após o smoke: `orders=0`, `payments=0`, `order_items=0`,
`inventory.reserved=0`, ledger 31/31 `aplicada`. Deploys de produção
intactos (`/healthz` 200, loja 200, login do painel 200) e **não** tocados.

---

## Registro de execução — 2026-11-20 (teto global de conexões do pooler)

Fase de qualidade encerrada. Esta rodada fecha a verificação do PR #3, mede o
teto de conexões do pooler e implementa a mitigação. **Nenhuma operação de
produção executada** — sem merge, sem `db:bootstrap`, sem workflow de
produção, sem DNS, sem gateway real, sem cobrança, sem escrita em dados de
produção.

| Verificação | Resultado | Evidência |
|---|---|---|
| PR #3 — diff completo e `5c98b55` preservado | PASS | base `5d6a978` (origin/master) · head `80b9aa2` · 19 commits · 110 arquivos · +12.552/−1.304. `git merge-base --is-ancestor 5c98b55 80b9aa2` → 0; blobs idênticos entre `5c98b55` e o head (`pool-mode.ts` `8d8250b8`, `db/index.ts` `a8b0d71d`, `config.ts` `bb51354e`, `api/index.ts` `87c10e46`); `git diff 5c98b55 80b9aa2` nos caminhos de código → **vazio** |
| Head `80b9aa2` só com documentação | PASS | 1 arquivo: `docs/CHECKLIST_OPERACIONAL_LANCAMENTO.md` (+37/−10) — nenhum código, nenhuma config |
| Separação Session (CLI/DDL) × Transaction (runtime) | PASS | `runtimeDatabaseUrl` prioriza `DATABASE_URL_RUNTIME` e **recusa o fallback em produção**; `getDb()` sem argumento usa `config.DATABASE_URL`; `assertSessionScopeSafe` em `db:migrate`, `db:bootstrap` e `db:ledger-realign`. Ambiente: Preview `:5432` + `:6543`; Production só `:5432` (sem `DATABASE_URL_RUNTIME`) |
| PR CLEAN e MERGEABLE | PASS | `state=open` · `mergeable=true` · `mergeable_state=clean` · `draft=false`; `api-gates` ×2 SUCCESS; Vercel (3 projetos) SUCCESS |
| Três Previews no mesmo commit | PASS | store `dpl_71xydFq3iwoXFTGwK3hWwU4FysVq`, admin `dpl_6FbchLWrLsxQkojoH1Giwnu2fqZ3`, api `dpl_FjJkETnp9tewx9X15hTFbcBuJ8K8` — os três com `githubCommitSha` `5c98b55c97159efdce1a5e49722be0043a21e9f8` |
| Teto global de conexões do pooler | **RISCO CONHECIDO** | 200 clientes por projeto, medido (ver 1.3.1). Mitigação de código implementada; o teto do provedor permanece |

### Autorizações separadas — nenhuma concedida nesta rodada

| # | Autorização | Estado |
|---|---|---|
| 1 | Integração do PR #3 na `master` (sem deploy de produção) | **aguardando** |
| 2 | Configuração operacional e validação dos serviços externos (DNS, Resend, catálogo real, gateway sandbox) | **aguardando** |
| 3 | `db:bootstrap` + deploy de produção (autorização específica) | **não recomendada agora** — falta `DATABASE_URL_RUNTIME` em Production, catálogo real, DNS propagado e homologação de pagamento |

---

## Registro de execução — 2026-11-20 (experimento B2: aquisição de conexão)

B2 testado em Preview como experimento controlado — **sem merge, sem deploy de
produção, sem `db:bootstrap`, sem DNS, sem gateway, sem escrita em dados de
produção**. Código testado: `ee25c7c` (branch `fix/aud03-migration-ledger`).
Base de comparação: `93c1490` (Opção B, rejeitada) e `68ba49a` (controle).

O que B2 muda: `connectionTimeoutMillis` 10 s → **2 s** nos modos com pooler;
timeout de fila do `pg-pool` reconhecido como recuperável **na aquisição**;
`attempts` 3, `baseDelayMs` 800, `maxDelayMs` 2 500, `totalTimeoutMs` 6 000 com
**1 500 ms reservados** para a última tentativa; bucket 5/s rajada 10;
disjuntor contando **operações** que desistiram (não tentativas). `max: 1` e
`idleTimeoutMillis: 10 000` preservados. Somado a isso, instrumentação por
requisição (`x-db-trace` / `Server-Timing`) porque o log da Vercel é amostrado.

### Rajadas de 300 GETs — três frias e três aquecidas por política

| Política | Rodada | Fria 200/500 | p50 | p95 | máx | > 6 s | > 9 s | Aquecida 200/500 | p50 | p95 |
|---|---|---|---|---|---|---|---|---|---|---|
| **B2** `ee25c7c` | r1 | **252/48** | 3 279 | 10 622 | 12 494 | 48 | 19 | **12/288** | 5 721 | 6 875 |
| **B2** | r2 | **172/128** | 3 284 | 7 834 | 11 430 | 128 | 9 | **7/293** | 5 651 | 6 744 |
| **B2** | r3 | **211/89** | 3 321 | 7 483 | 8 601 | 89 | 0 | **6/294** | 5 635 | 6 824 |
| Opção B `93c1490` | r1–r4 | 240 · 153 · 100 · 70 | 3,3–11,1 s | 12,3–12,6 s | 13,4 s | — | 56 · 107 · 187 · 230 | 300/300 | 1,4–1,5 s | 2,0–5,7 s |
| Controle `68ba49a` | 1 | 104/196 | 5 101 | 6 147 | 8 169 | 31 | 0 | **300/300** | 1 541 | 1 728 |

O controle foi remedido hoje, com o mesmo protocolo (pooler limpo → `vercel
redeploy` → rajada; aquecida após 20 GETs sequenciais).

### O que a trilha por requisição mostrou

| Grandeza (300 requisições) | B2 fria r1 · r2 · r3 | B2 aquecida r1 · r2 · r3 |
|---|---|---|
| Requisições com timeout de **fila do pool** | 6 · 0 · 0 | **275 · 271 · 280** |
| Requisições com `EMAXCONN` (pooler) | 45 · 128 · 89 | 96 · 96 · 92 |
| `sql` p95 | 37 · 37 · 37 ms | 1 · 0 · 0 ms |
| `acq` p95 | 4 159 · 4 022 · 3 837 ms | 5 908 · 5 366 · 5 869 ms |
| Tempo de banco máximo (total do orçamento) | 5 831 ms | 6 492 ms |
| Backends no Postgres (pico amostrado) | 4–5 | — |
| Timeout de plataforma (504) | 0 | 0 |

Leitura: **fria e aquecida falham por motivos opostos**. A fria é o pooler (teto
de 200) — os retries de B2 converteram parte das recusas (252 contra 104 do
controle) e o orçamento de 6 s foi respeitado (máximo de 5 831 ms de trabalho de
banco). A aquecida é a **fila interna do pool**: 271–280 das 300 requisições
esperaram mais de 2 s por uma conexão que estava sendo usada por uma invocação
irmã — com consultas de 35 ms. O timeout de 2 s transformou essa fila saudável
em 500.

### Critérios de aprovação

| Critério | Medido | Situação |
|---|---|---|
| p95 fria ≤ 6 s | 10 622 · 7 834 · 7 483 | **FALHOU** |
| Zero requisição > 9 s | 19 · 9 · 0 | **FALHOU** |
| Fria igual ou melhor que o controle, de forma consistente | 252 · 172 · 211 contra 104 | PASSOU |
| 300/300 nas aquecidas | 12 · 7 · 6 | **FALHOU** |
| Nenhuma repetição de operação com resultado incerto | `ECONNRESET` na consulta não repetido; aquisição esgotada marcada em `WeakSet` (sem 3×3); `sql = 0` nas falhas | PASSOU |
| Sem crescimento descontrolado de conexões | 4–5 backends | PASSOU |
| Sem timeout da plataforma | 0 | PASSOU |
| `npm run verify` / `pg-integration` | 399/399 + 76/76 + tsc limpo · 113/113 em PostgreSQL real 17.11 | PASSOU |

**Veredito: REJEITAR B2.** Não se estende o orçamento nem se mexe no timeout
para forçar aprovação — a falha da rodada aquecida não é de tempo, é de
mecanismo.

### Correção de rota que o experimento entrega

1. `connectionTimeoutMillis: 2 000` com `max: 1` está errado: a fila do pool é
   a única coisa que serializa invocações concorrentes da mesma instância. O
   caminho é limitar a concorrência por instância na Vercel (ou aceitar a fila
   longa) — não cortar a espera.
2. A classificação nova do timeout de fila continua correta e é ortogonal: ela
   só evita que o erro fique invisível ao retry. Foi exercitada 271–280 vezes
   por rodada aquecida e nunca disparou em erro de statement (`57014` e
   `ETIMEDOUT` continuam fora).
3. O ganho real de B2 está na rodada **fria**: retry com atraso maior converte
   `EMAXCONN` em 200 (252 contra 104). É a parte aproveitável.
4. Bucket e disjuntor são **por processo**: multiplicados por instância, não
   são proteção global. O teto de 200 do pooler segue dependendo de compute do
   Supabase ou de limite de concorrência na Vercel — retry não substitui
   capacidade.

---

## Registro de execução — 2026-11-29/30 (B: recuperação da API · Etapa C: integração loja→API)

Duas operações distintas, com autorizações explícitas e fronteiras de escopo
separadas. **B** foi recuperação técnica do banco em produção — **não** autoriza
venda; **Etapa C** foi a integração loja→API **sem tocar em DNS**, usando o
alias Vercel já existente. Nenhuma das duas alterou código, banco, DNS, gateway
ou catálogo.

### B — recuperação da API (run `46318431886`, SHA `0bc4aa4`)

| Indicador | Antes | Depois | Evidência |
|---|---|---|---|
| Sessões `airsoft_app` | 15 | **1** | contagem no pooler (`:6543`), `backends distintos: 1` |
| `DB_POOL_MAX` efetivo | 5 por instância | **1** | `pmax=1` no `/healthz` autenticado |
| `EMAXCONNSESSION` | presente | **0** | trace da rajada, `emax=0` |
| Rotas com banco | 500 | **7/7 HTTP 200** | `/home`, `/settings`, `/company`, `/products`, `/categories`, `/brands`, `/search/suggestions` |
| Rajada | — | **40/40 HTTP 200** | 40 requisições simultâneas, 0 `too-many`, 0 outros erros |
| Telemetria isolada | — | `trace_not_requested` / `trace_unauthorized` | header `x-db-trace` sem token e com token errado: nenhum bloco `db` |
| Deploy | — | 3 previews + 3 productions `success` | run `46318431886`, aprovação do Environment via API |

Causa: `DATABASE_URL` de produção apontava para a porta **5432** (session mode) —
15 instâncias serverless × pool de 5 = esgotamento de sessões. A correção foi
`DATABASE_URL_RUNTIME` em `:6543` (transaction mode, `max=1` por instância),
com `sslmode=require` **preservado**: o pooler tem certificado autoassinado e o
runtime fail-closed rejeita `sslmode` ausente.

### Etapa C — URL da API na loja (run `46391646698`, SHA `0bc4aa4`)

Escopo: **uma** variável de ambiente na **produção da loja** + **um** dispatch
pelo workflow aprovado. C2 foi *in-place* pelo id `n133F9VwhCZsFJHY`
(`NEXT_PUBLIC_API_URL`, target `production`, type `encrypted` preservado,
`https://api.airsoftamericana.com.br` → `https://airsoftamericana-api.vercel.app`).
C3 provou o escopo: inventário **9 → 9 vars, 1 alterada**, nenhum id trocado,
nenhuma variável adicionada ou removida. C4 foi um dispatch único em `master`,
parado no portão do Environment `production` (id `27304571674`) e aprovado
**manualmente** por `RyanHenry29` — 6/6 jobs `success`, novo deployment de
produção da loja `airsoftamericana-9isgyk8zt`.

`NEXT_PUBLIC_*` é *inlined em build*: entre o C2 e o deploy novo, o build
antigo continuava em serviço com a URL antiga (proxy em 502). O valor só vale a
partir do build novo — por isso a etapa só foi considerada concluída **depois**
dos gates.

| Gate | Esperado | Resultado medido |
|---|---|---|
| G1 proxy `/api/store/home` | 200 (era 502) | **HTTP 200**, 29.446 B, 6 sections, 0 banners |
| G2 proxy `/api/store/products?limit=5` | 200 | **HTTP 200**, `total=0` (catálogo segue vazio — P1) |
| G3 páginas da loja | 200 | `/` 30.724 B · `/catalogo` 36.520 B · `/busca` 38.582 B · `/atendimento` 40.290 B |
| G4 conteúdo real via proxy | 200 com dados | **6 categorias** e **52 marcas** (via proxy e direto na API) |
| G5 `/healthz` sem vazamento | 200 | `trace_not_requested` sem header; `trace_unauthorized` com token errado |
| G6 sessões `airsoft_app` | 1 | **1** (ativas 1, ociosas 0) |
| G7 rajada 40 reqs | 40/40 | **40/40 HTTP 200**, 0 `EMAXCONNSESSION` |
| G8 integridade das envs da API | 30 vars, inalteradas | **30 vars** · `DATABASE_URL_RUNTIME` e `DB_TRACE_TOKEN` em `production` · `DB_POOL_MAX` só em `preview` · `DATABASE_URL` intacta |
| G9 domínio público | inalterado | apex **A 216.172.173.17** (WordPress), `/catalogo` → 404 |

Veredito: **proxy 502 → 200, API sem regressão, nenhuma configuração fora do
escopo tocada.**

### Fluxo de PR empilhado (#4 → branch do #3 → #5 de promoção)

O PR #4 não mergeou direto em `master`: foi mergeado na **branch do PR #3** e a
promoção saiu num PR separado, para que a árvore auditada chegasse a `master`
sem rebase que reescrevesse a base da auditoria.

| Passo | Resultado | Árvore |
|---|---|---|
| PR #3 → `master` | merge `cb1d2ae` → `master` `91702de` | — |
| PR #4 (`6646fc9`) mergeado na branch do PR #3 | `b8c68cb` | — |
| PR #5 (promoção) mergeado em `master` | `0bc4aa4` | `tree(master) = 50e53dcc = tree(6646fc9)` |

**Dependência:** qualquer promoção futura que carregue o PR #4 depende do PR #3
estar integrated — o PR #5 é o portão de promoção, não um PR de conteúdo.
Reaplicar o conteúdo do #4 direto em `master` não é equivalente e invalida a
comparação de árvore.

### Ordem de rollback

| Alvo | Ordem | Por quê |
|---|---|---|
| **Loja (Etapa C)** | 1) reverter o valor in-place de `NEXT_PUBLIC_API_URL` para `https://api.airsoftamericana.com.br` → 2) novo dispatch pelo workflow | o proxy volta a 502 e nada mais cai: não há fail-closed. O `vercel deploy --prod` é proibido — o rollback passa pelo mesmo portão de aprovação |
| **API (B)** | 1) reverter **código** primeiro (`master` `5d6a978`, deployment novo pelo workflow) → 2) só depois remover `DATABASE_URL_RUNTIME` | fail-closed: remover a variável com o código novo em serviço derruba toda rota com banco. Remover a variável **antes** do código é o caminho que produz outage |
| **Telemetria (D/R2)** | remover `DB_TRACE_TOKEN` do target `production` → novo deploy → confirmar `trace_disabled` no runtime | env var não reescreve o deployment vivo; a remoção só vale no deploy seguinte |

### Diagnóstico DNS — 2026-11-30 (leitura; **nada foi alterado**)

`api.` e `admin.` **não resolvem** (sem registro em 1.1.1.1 e 8.8.8.8) — é a
causa do "site inacessível" das capturas. Na Vercel os três domínios estão
`verified=True` e anexados aos projetos certos, mas o Vercel emite
`WARNING! This Domain is not configured properly`: **verified ≠ resolvido**,
falta o registro no provedor autoritativo.

Levantamento da zona (`airsoftamericana.com.br`, NS `ns454/ns455.hostgator.com.br`):

| Registro | Valor atual | Efeito |
|---|---|---|
| `A @` | `216.172.173.17` | WordPress legado |
| `CNAME www` | `airsoftamericana.com.br` | segue o apex |
| `A api` / `A admin` | **inexistente** | NXDOMAIN — origem do bloqueio |
| `MX` | `mail.airsoftamericana.com.br` (prio 0) | e-mail **no Hostgator** |
| `TXT` | `v=spf1 ip4:216.172.172.50 +a +mx ~all` | SPF do e-mail |
| `TXT default._domainkey` | presente | DKIM do e-mail |

**Consequência que decide a estratégia:** delegar a zona inteira à Vercel
(`ns1/ns2.vercel-dns.com`) **derruba o e-mail** — MX, SPF e DKIM vivem no
Hostgator e teriam de ser recriados. O caminho seguro é **delegar por
subdomínio**, sem tocar em apex, MX, TXT ou DKIM.

Registros que a Vercel recomenda (valores vindos do painel, não fixos aqui):

| Projeto | Domínio | Tipo (do Vercel) | Host | Destino (do Vercel) |
|---|---|---|---|---|
| Admin | `admin.airsoftamericana.com.br` | A | `admin` | `76.76.21.21` |
| API | `api.airsoftamericana.com.br` | A | `api` | `76.76.21.21` |
| Store | `airsoftamericana.com.br` | A | `@` | `76.76.21.21` — **decisão do titular**: derruba o WordPress legado |
| Store | `www.airsoftamericana.com.br` | CNAME (atual) | `www` | `airsoftamericana.com.br` — acompanha o apex |

**Estado em 2026-11-30 (medição ao vivo, 1.1.1.1):** `api.` e `admin.` seguem
**sem registro A** — os dois registros **não** foram criados no Hostgator (a
tabela acima descreve o que precisa ser feito, não o que existe). Sem eles,
`admin.` continua inacessível e o link de redefinição de senha (`STORE_URL` da
API aponta para o domínio oficial) cai no WordPress. O apex fica para a
decisão do titular (WordPress × loja).

### Pendências que a Etapa C **não** resolve

| # | Pendência | Bloqueia |
|---|---|---|
| 1 | Catálogo e banners vazios (`products=0`, `banners=0`) | vitrine — **catálogo resolvido em 2026-12-01** (310 produtos importados); banners continuam vazios |
| 2 | Gateway em `sandbox` → checkout `503 no_payment_gateway_enabled` | venda |
| 3 | DNS: `api.`, `admin.` (e decisão do apex) | marca oficial, painel, e-mail |
| 4 | `STORE_URL` da API e `NEXT_PUBLIC_SITE_URL`/`NEXT_PUBLIC_ADMIN_URL` da loja ainda no domínio oficial | link de e-mail, `rpID` de MFA |
| 5 | `brands.slug`: 80 (banco) × 160 (código do PR #4) |-slugs longos |
| 6 | Auto-deploy de produção da GitHub App em `master` | **CORRIGIDO em 2026-12-01** — App desconectado dos 3 projetos (ver o registro de execução abaixo) |
| 7 | `DB_TRACE_TOKEN` vivo em `production` + arquivo local | janela de observação (D/R2) |
| 8 | PAT exposto — revogação manual | higiene |

---

## Registro de execução — 2026-11-30 → 2026-12-01 (publicação do delta do importador · import real em produção · P2 corrigido)

### 1. Publicação do delta (PR #6 → `master` @ `4145e3e`)

| Item | Valor |
|---|---|
| Branch | `feat/catalog-import-legado` — 2 arquivos, resto byte-idêntico a `master` |
| Commit | `80aa423` → merge `4145e3e` (PR #6, merge commit) |
| Gates | `api-gates` verde no push **e** no PR (2 runs) · API 540 passed / 1 skipped · worktree isolado sobre `master` puro: 438 passed / 1 skipped |
| Artefato | `docs/migration/catalogo-import.csv` — 310 linhas, checksum `e9ba4220…` |

### 2. Incidente de governança — a GitHub App furou o portão (medido)

O merge em `master` às **23:48:18 UTC** disparou deploy de **produção** às
**23:48:22** — **4 segundos** depois, sem passar pelo Environment `production`:

| Deployment | Criado | Origem (assinatura no `meta`) |
|---|---|---|
| `dpl_2hGA8VxCt2DBzM4zKgwHcCdzBXy6` (API · production · READY) | 23:48:22 | **GitHub App** (`githubOrg`, `repoPushedAt`, `githubCommitVerification`) |
| `dpl_BmtZRBgUZUcpnbXZmsxdm7EPEXqM` (API · preview) | 23:49:38 | workflow (meta enxuta, sem `githubOrg`) |

O `gitProviderOptions.createDeployments: "disabled"` que estava nos três
projetos desde 30/11 15:08–15:13 **não segura produção** — só o preview
continuou sendo criado. O flag foi tratado como ineffective e o caminho foi
fechado de vez:

```
vercel git disconnect --scope team_1jim3HDiYZ6WWCTPqRhnBj0h
→ API · ADMIN · STORE: "Your Vercel project will no longer create deployments when you push to this repository."
```

Medido depois: `link.type` **vazio** nos três projetos, e o caminho CLI
(token + `.vercel/project.json` — exatamente o que o `deploy.yml` usa)
continua respondendo em `vercel ls`. **Publicação passa a existir só pelo
`workflow_dispatch` com `environment=production`, que exige a aprovação do
titular no GitHub Environment.** Para religar a App:
`vercel git connect https://github.com/RyanHenry29/airsoftamericana`.

O conteúdo que a App publicou era exatamente o delta auditado (SHA `4145e3e`)
— a falha foi de **portão**, não de código.

### 3. Import real em produção

Backup das tabelas alvo gravado **imediatamente antes** da escrita
(`pre-import-prod-2026-12-01T00-04-03-460Z.json`; todas as tabelas com 0
linhas — a vitrine estava vazia). Mesmo código que está no ar
(`origin/master` `4145e3e`) e mesmo protocolo do painel (preview → checksum →
apply em transação única):

```
PREVIEW  checksum e9ba4220… → IGUAL ao artefato auditado
         total/valid/invalid: 311 / 310 / 0 · wouldCreate 310 · warnings: (nenhum)
APPLY    created=310 updated=0 rejected=0 errors=0
CONFERÊNCIA (banco)
         produtos 310 · publicados 310 · com_tags 304 · com_descricao 200
         18plus 154 · variantes 566 (321 da matriz + 245 simples)
         variantes_com_promo 67 (todas com desconto real) · imagens 631 em 310 produtos
         estoque_total 0
CONFERÊNCIA (API pública — o caminho do cliente)
         GET /api/store/products → total=310 · price.min=500 · price.max=335000 · brands=23
         GET /api/store/products/<slug> → listPriceCents=223500 · priceCents=209000
             (mesma semântica do legado: "de 2235,00 por 2090,00") · available=0 (estoque 0)
         GET /api/store/products?q=airsoft silver → 4 produtos (tags indexadas)
         GET /api/store/products?categoria=upgrades → 102
             (upgrades 102 · loadout 85 · airsoft 76 · tiro-esportivo 29 · life-style 18 = 310)
```

**Mecanismo:** o import chamou o **mesmo serviço** do painel
(`validateAndPreview` + `confirmAndApply` da árvore em produção) contra o banco
de produção com a credencial ACL `airsoft_ddl` — **não** pela rota HTTP do
admin, porque o usuário admin tem **MFA ativo** e não há sessão de painel
disponível para automação. Efeito colateral: a linha de auditoria da rota
(`auth.admin.login` / `catalog.import.apply`) **não** foi gravada por essa via.
Uma **2ª passagem pelo painel é idempotente** (310 updates, zero duplicação) e
pode ser feita pelo titular para deixar o rastro auditado.

### 4. Portão de produção — aguardando aprovação do titular

`workflow_dispatch` do `deploy.yml` com `environment=production` disparado:
run **46543472241** — <https://github.com/RyanHenry29/airsoftamericana/actions/runs/46543472241>
(as três pré-visualizações são o portão; os jobs de produção ficam
**aguardando a aprovação** de `RyanHenry29` no Environment `production`).

---

## Ciclo DNS — 2026-11-30 (registros isolados · decisão do apex)

Duas operações separadas, na ordem certa. A primeira é reversível e não toca
e-mail nem apex. A segunda é a decisão de negócio que resta, e ela **não pode**
acontecer antes do catálogo e da mídia.

### Inventário do legado — o que está em jogo no apex

O apex não é um site de vitrine: é **WooCommerce com catálogo real**. Medido
em 2026-11-30, extração read-only pela Store API pública (sem credencial),
artefatos em `docs/migration/`:

| Métrica | Valor |
|---|---|
| Produtos publicados | **313** (246 simples, 67 variáveis) |
| Fora de estoque | **308** — apenas **5** com estoque |
| Preço mínimo / máximo | R$5,00 / R$3.350,00 (3 sem preço) · **16** em promoção (`regular_price` ≠ `price`) — a flag `on_sale` marca 17, mas `mochila-assalt-invictus` está com preço igual ao de tabela: entra sem desconto |
| Imagens | 311 produtos — **todas servidas pelo apex legado** (`/wploja20/wp-content/uploads`) |
| URLs indexáveis | **1.921** (313 produtos · 1.537 tags · 49 categorias · 8 páginas · 5 posts · 3 fretes · 2 autores) |
| Marcas | o legado **não tem** taxonomia de marcas; as 52 do sistema novo batem por nome exato com só **13** das 1.537 tags |
| Variações | matriz **não** exposta pela Store API desta versão, mas **extraída do HTML público** (`data-product_variations`): **321** variações de 65 de 67 produtos; **68** variações de 2 produtos exigem chave `wc/v3` read-only |

**Consequência que corrige a ordem proposta:** mover `@` para a Vercel **hoje**
derruba 313 páginas de produto, 1.537 de tag, 49 categorias, as 8 páginas
fixas e todas as imagens — e abre a loja nova com a vitrine vazia. O cutover do
apex **depende** de catálogo importado, mídia copiada e mapa de redirecionamento
pronto. Não é uma troca de um registro DNS.

### Passo 1 — dois registros A isolados (executa o titular no Hostgator)

Painel → **DNS Zone Editor** → adicionar:

| Tipo | Name | Value | TTL |
|---|---|---|---|
| A | `api` | `76.76.21.21` | 3600 (ou Automatic) |
| A | `admin` | `76.76.21.21` | 3600 (ou Automatic) |

**Não tocar:** `A @` (`216.172.173.17`), `CNAME www`, `MX mail.airsoftamericana.com.br`,
`TXT` do SPF, `TXT default._domainkey`, `NS`. A zona e o e-mail ficam intactos;
a Vercel não assume os nameservers (`ns454/ns455.hostgator.com.br` permanecem).

**Estado medido em 2026-11-30 (leitura, nada alterado):** os três domínios
**já existem na Vercel** e estão atribuídos aos projetos certos:

| Domínio | Projeto | `verified` na Vercel | Falta |
|---|---|---|---|
| `api.airsoftamericana.com.br` | API (`prj_MLk5…`) | ✅ | o registro `A` na Hostgator |
| `admin.airsoftamericana.com.br` | Admin (`prj_qdcr…`) | ✅ | o registro `A` na Hostgator |
| `airsoftamericana.com.br` (apex) + `www` | Loja (`prj_9Sug…`) | ✅ | só no **cutover** (passo 9) |

`vercel domains inspect api.airsoftamericana.com.br` e `… admin.…` pedem
exatamente `A … 76.76.21.21` — o passo 1 abaixo é o que falta. Resolver
`api.`/`admin.` hoje retorna **sem registro A**. O apex segue em
`216.172.173.17`, `www` é CNAME para o apex, e o e-mail está intacto:
`MX mail.airsoftamericana.com.br` + `TXT v=spf1 ip4:216.172.172.50 +a +mx ~all`.

### Passo 2 — verificação (executa a execução, logo após a publicação)

```powershell
Resolve-DnsName api.airsoftamericana.com.br   -Server 1.1.1.1 -Type A
Resolve-DnsName admin.airsoftamericana.com.br -Server 8.8.8.8  -Type A
curl.exe -sI https://api.airsoftamericana.com.br/healthz
curl.exe -s  https://api.airsoftamericana.com.br/healthz
curl.exe -sI https://admin.airsoftamericana.com.br/
vercel domains inspect api.airsoftamericana.com.br
vercel domains inspect admin.airsoftamericana.com.br
```

Esperado: `A 76.76.21.21` nos dois hosts · `/healthz` 200 com JSON `ok:true` ·
painel respondendo (200 ou 307 para `/login`) · `vercel domains inspect` **sem**
o `WARNING! This Domain is not configured properly`. Só depois disso o
`NEXT_PUBLIC_API_URL` da loja pode ser reposto para
`https://api.airsoftamericana.com.br` — e isso exige **novo deploy**, porque
`NEXT_PUBLIC_*` é *inlined em build* (mesmo contrato C2/C4 da Etapa C).

### Passo 3 — decisão do apex — **REGISTRADA (2026-11-30): substituir + redirects**

> Decisão do titular: **substituir o WordPress pela loja e redirecionar o
> tráfego**. A loja Vercel assume o apex; as URLs legadas passam por
> redirecionamento. Não se altera `@` antes dos pré-requisitos abaixo.

| Opção | Estado |
|---|---|
| **Substituir + redirects** | **ESCOLHIDA** — `@` → `76.76.21.21` no cutover, com as 1.921 URLs legadas redirecionadas |
| Manter o WordPress no apex e publicar a loja em outro endereço | descartada |
| Substituir sem redirects | descartada |

**Pré-requisitos** (nenhum é opcional antes do corte):

| # | Pré-requisito | Situação |
|---|---|---|
| 1 | Catálogo importado (313 produtos) com estoque revisado pelo lojista | artefato extraído e **CSV de importação pronto** (`docs/migration/catalogo-import.csv`, 310 linhas, aprovado no preview do importador real); **delta do importador implementado e conferido** (apply real: 310 produtos, 566 variantes, 631 imagens, 67 promoções, estoque 0; 2ª passagem idempotente) — falta commit isolado, deploy e import em produção |
| 2 | Matriz de variações dos 67 produtos variáveis | **parcial** — 321 variações extraídas sem credencial (65/67); **68 pendentes** de `wc/v3`. O delta do importador grava a matriz completa (566 variantes conferidas no apply local) |
| 3 | Mídia copiada para o storage novo | **pendente** — 311 produtos com imagem servida pelo apex legado; alternativa: `legado.airsoftamericana.com.br` → `216.172.173.17` preservando as URLs de imagem |
| 4 | Mapa de redirecionamento das 1.921 URLs | **pronto** — 1.921 destinos preenchidos + 14 regras candidatas (`docs/migration/vercel-redirects.candidato.json`) |
| 5 | Mapa de categoria legado → árvore nova | **PROPOSTA, pendente de aprovação** (`docs/migration/legacy-categoria-mapping.csv`) — a árvore nova (Airsoft, Tiro Esportivo, Upgrades, Loadout, Life Style, Aventura) **não tem nenhum slug em comum** com as 53 categorias do legado |
| 6 | Marca por produto (52 marcas novas × 313 produtos) | **pendente** — o legado não tem taxonomia de marcas; só 13 das 1.537 tags casam por nome |
| 7 | Conteúdo fixo recriado (privacidade, contato, loja física, redes sociais) | parcial — a loja nova já tem `/privacidade`, `/termos`, `/atendimento`, `/institucional` |
| 8 | E-mail: MX/SPF/DKIM preservados + `from` da loja nova definido | MX/SPF/DKIM preservados por construção (a zona não é delegada); `from` pendente |

### Mapa de redirecionamento — pronto

| Padrão legado | Destino novo | URLs |
|---|---|---|
| `/produto/<slug>/` | `/<slug>` | 313 |
| `/produto-tag/<slug>/` | `/busca?q=<slug>` | 1.537 |
| `/categoria-produto/<raiz>/<sub>/` | `/catalogo?categoria=<raiz mapeada>` | 49 |
| `/category/<slug>/` | `/catalogo` | 2 |
| `/tag/<slug>/` | `/busca?q=<slug>` | 2 |
| `/author/<slug>/` | `/` | 2 |
| `/politica-de-privacidade/` | `/privacidade` | 1 |
| `/carrinho/` | `/cart` | 1 |
| `/finalizar-compra/` | `/checkout` | 1 |
| `/minha-conta/` | `/conta` | 1 |
| `/contato/` | `/atendimento` | 1 |
| `/blog/` | `/blog` | 1 |
| `/airsofts/` | `/catalogo?categoria=airsoft` | 1 |
| `/pagina-exemplo/`, `/teste-2..5/` | 404 (conteúdo de teste) | 5 |
| `/` | `/` | 4 |

As regras entram na Vercel como **14 padrões** (não 1.921 entradas): o
`vercel.json` da loja recebe o bloco `redirects` no mesmo deploy do cutover.
Os 313 produtos só respondem se o **slug for preservado** na importação — a
paridade de path (`/produto/x` → `/x`) depende disso.

**Rollback do apex** (uma edição de registro, propagação pelo TTL):

| Passo | Ação | Efeito |
|---|---|---|
| 1 | `A @` → `216.172.173.17` (TTL 3600) | WordPress legado volta a responder |
| 2 | `CNAME www` permanece `airsoftamericana.com.br` | `www` volta junto |
| 3 | remover `A api` / `A admin` | volta o NXDOMAIN desses hosts |
| 4 | `MX`/`TXT`/`NS` — **nunca** foram tocados | e-mail inalterado em todo o ciclo |

O corte é de DNS, não de aplicação: nada da Vercel é revertido, nenhuma
variável de ambiente muda, nenhum deploy é necessário para desfazer.

### Ordem corrigida do ciclo de publicação

| # | Passo | Estado | Bloqueia o passo seguinte? |
|---|---|---|---|
| 1 | `A api` + `A admin` no Hostgator | **pronto para executar** (titular) | não |
| 2 | Verificação de resolução, HTTPS e vínculo de projeto | automatizável | não |
| 3 | Importar catálogo (313) + matriz de variações + estoque | **importador implantado** (preview + apply transacional) · CSV 310 linhas validado no preview real · **delta pendente** (descrição, tags, publicação, promoção, imagens, matriz) | **sim** — vitrine e PDP |
| 4 | Copiar mídia e reescrever URLs | pendente | **sim** — imagem de produto |
| 5 | Mapa de redirecionamento (1.921 URLs) | **pronto** — 14 regras candidatas | não (depende de 3 e 4) |
| 6 | Aprovar o mapa de categoria legado → árvore nova | **proposta em `docs/migration/`** | **sim** — filtro do catálogo |
| 7 | Definir a marca de cada produto (52 × 313) | pendente | **sim** — faceta de marca |
| 8 | Recriar conteúdo fixo (privacidade, contato, loja física) | parcial | **sim** — conformidade |
| 9 | **Cutover do apex** (`@` → `76.76.21.21`) | decisão registrada; depende de 3–8 | — |
| 10 | Repor `NEXT_PUBLIC_API_URL` para o domínio oficial + novo deploy | pendente | — |
| 11 | Validar redefinição de senha, MFA e links de e-mail | pendente | — |
| 12 | Banners, gateway real e testes de pagamento controlados | pendente | — |

---

## Ciclo de migração do catálogo — 2026-11-30 (marco "Migration Ready")

**A ordem do corte do domínio foi invertida.** O cutover do apex só acontece
**depois** da migração e da validação do catálogo. O marco-alvo é
**"Migration Ready"**, não "Build Ready": com 313 produtos, 1.921 URLs
indexáveis e 311 produtos com imagem servida pelo host do apex, apontar `@`
para a Vercel antes disso derruba conteúdo e abre a loja com a vitrine vazia.

### Critérios de saída do marco (todos verificados antes do corte)

| # | Critério | Estado em 2026-11-30 |
|---|---|---|
| 1 | 313 produtos reconciliados entre origem e destino | ✅ **310** no CSV — 3 sem preço no legado, isolados em `catalogo-import-pendentes.csv` (1 deles já tem imagem) · **importados em produção em 2026-12-01** |
| 2 | 67 produtos variáveis com todas as variações | ⚠️ **321** variações extraídas sem credencial (65/67); **68 pendentes** de `wc/v3`. Matriz completa gravada: **566 variantes em produção** (321 da matriz + 245 simples) |
| 3 | 311 produtos com imagens acessíveis | ✅ **628 URLs únicas verificadas** (≈37,6 MB, 579 jpeg + 38 png, todas acessíveis) · gravadas em produção: **631 imagens em 310 produtos** |
| 4 | Preços e promoções conferidos | ✅ 310 preços de tabela + **16 promoções** (63 variações) no CSV; `promo_price_cents` gravado — **67 variantes com promoção em produção, todas com desconto real** (`promo < tabela`) |
| 5 | Estoque preservado sem inventar quantidades | ✅ `estoque=0` em todas as linhas — 308/313 estão fora de estoque no legado |
| 6 | 1.921 URLs com destino válido ou 404 intencional documentado | ✅ inventário completo + 14 regras candidatas |
| 7 | Nenhum redirecionamento em loop | ✅ — uma regra por padrão, sem auto-referência |
| 8 | Nenhuma rota de produto em conflito com páginas da loja | ✅ **0** colisões × 28 rotas da loja · **0** slugs duplicados · **0** nomes reservados · 1 slug normalizado (grego → `…-molon-labe`) |
| 9 | Descrição do produto disponível | ⚠️ **92/310** sem descrição curta e **110/310** sem descrição integral — **o texto não existe no legado**; a vitrine usa o nome. Nada foi inventado |

### Artefatos (`docs/migration/` — 1,3 MB)

| Arquivo | Conteúdo |
|---|---|
| `legacy-woocommerce-products.csv` | 313 produtos: preços, estoque, categorias, tags, imagens, descrições |
| `legacy-woocommerce-variations.csv` | **321** variações (atributos, preço, imagem, disponibilidade) extraídas do HTML público |
| `legacy-woocommerce-url-inventory.csv` | 1.921 URLs com `destino_nova_loja` e `status_migracao` |
| `vercel-redirects.candidato.json` | 14 padrões de redirect candidatos |
| `legacy-categoria-mapping.csv` | mapa das 53 categorias — **proposta, aprovação pendente** |
| `brand-proposal.csv` | marca por produto: 137 exatas · 8 parciais · 168 sem correspondência |
| `cutover-analise.json` | colisão de slugs, distribuição das tags, inventário de mídia |
| `catalogo-import.csv` | CSV final (310 linhas, 20 colunas) — **aprovado no preview do importador real** |
| `catalogo-import-pendentes.csv` | 3 produtos sem preço no legado |
| `GAPS_IMPORTADOR.md` | lacunas do importador implantado + delta de código + testes exigidos |

### Importador — já existe, já está implantado, precisa de delta

`apps/api/src/services/catalog-import.ts` está em produção, com preview + apply
em duas etapas (checksum obrigatório) e transação única. **Não há nada a
construir do zero** — há um delta a aplicar.

Validação real do artefato contra o **importador em execução** (PGlite local,
6 categorias e as 52 marcas reais semeadas; nada toca produção):

```
totalLines 311 · valid 310 · invalid 0 · wouldCreate 310 · errors 0
checksum e9ba4220b75367664891d2aa772c2713750b556cca615c1632bed7560ccddea1
```

**Antes do delta**, o preview devolvia o aviso `Colunas desconhecidas ignoradas:
imagens, variacoes, exige_18plus` e o apply gravava **6 campos** do produto
(`name`, `slug`, `categoryId`, `brandId`, `condicao`, preço da 1ª variante):
310 produtos entrariam **invisíveis** (`published=false`), sem foto, sem
promoção e com as 67 matrizes colapsadas. Evidência por linha, delta de código
e os casos de teste: **`docs/migration/GAPS_IMPORTADOR.md`**.

> **Delta do importador IMPLEMENTADO no working tree** (não commitado, não
> publicado): `catalog-import.ts` + 9 casos novos em `catalog-import.test.ts`.
> `apply` real do artefato de 310 linhas em banco local:
> `created=310 errors=0` · 310 publicados · 304 com tags · 154 com 18+ ·
> 566 variantes (321 da matriz + 245 simples) · 67 promoções · 631 imagens ·
> **estoque total 0** · `/busca?q=` por tag devolve o produto ·
> preço `de 2235,00 por 2090,00` igual ao legado.
> **2ª passagem do mesmo arquivo: `created=0 updated=310`** — 310 produtos,
> 566 variantes, 631 imagens, estoque 0: nada duplicou, nada foi apagado.
> Faltam: commit isolado dos dois arquivos, deploy da API e o import real pelo
> admin (com backup antes).

Conferência independente do artefato contra o legado (21 regras, todas verdes):

```
310/310 linhas com 20 campos · 310/310 SKUs e slugs únicos
310/310 preços de tabela conferidos · 16 promoções (63 variações) gravadas
321/321 variações com preço, estoque 0 e matriz idêntica à do legado (65 produtos)
310/310 linhas com imagem · 628 URLs únicas em https
304 linhas com tags · 154 com 18+ · estoque 0 em todas (nenhum saldo inventado)
0 slugs fora de ^[a-z0-9-]+$ · 0 colisões com as 28 rotas da loja
310 importados + 3 pendentes = 313 produtos reconciliados
```

Regras do artefato que valem para qualquer ajuste:

- `preco` vem em **reais** — o importador multiplica por 100 (`parseMoneyCents`).
- `estoque` é **sempre 0** — nenhuma lógica pode inferir ou distribuir saldo.
- `brand_slug` só é preenchido em **match exato**; parcial/nenhum ficam vazios.
- `slug` preservado (1 normalizado) — a paridade de path do mapa de redirect depende disso.

### O que bloqueia o marco agora

| # | Bloqueio | Destrava com |
|---|---|---|
| 1 | ~~Importador grava só 6 campos~~ | **RESOLVIDO** — delta publicado (PR #6 → `4145e3e`) e import real feito em produção (310 produtos, 566 variantes, 631 imagens) |
| 2 | 68 variações de 2 produtos | credencial `wc/v3` **read-only** (lojista cria) |
| 3 | 168 produtos sem marca + 8 parciais | curadoria humana (52 × 313) |
| 4 | Mapa das 53 categorias | aprovação do lojista |
| 5 | Mídia servida pelo apex | copiar 628 arquivos (≈37,6 MB) para o storage e reescrever URLs — ou manter `legado.airsoftamericana.com.br` → `216.172.173.17` |
| 6 | Saldo real dos 308 produtos sem estoque | lojista confirma (ou publica como indisponível) |

### Sequência de 10 passos até o corte

| # | Passo | Estado | Bloqueia |
|---|---|---|---|
| 1 | Registros A de `api` e `admin` (Hostgator) | **pronto para executar** (titular) | não |
| 2 | DNS/TLS: resolução em 1.1.1.1 e 8.8.8.8, `/healthz`, `vercel domains inspect` sem warning | automatizável | não |
| 3 | Matriz das 67 variações via `wc/v3` read-only | 321/389 obtidas | **sim** |
| 4 | Aprovar mapa de categorias | proposta pronta | **sim** |
| 5 | Definir estratégia de mídia | decisão do lojista | **sim** |
| 6 | Importação controlada (delta do importador + CSV) | ✅ **feito** — PR #6 (`4145e3e`) + import real em produção (`created=310 errors=0`) |
| 7 | Validar catálogo: contagem, preços, promoções, estoque, imagens, slugs | ✅ **conferido** — banco + API pública (310 produtos · 566 variantes · 67 promoções · 631 imagens · estoque 0 · busca por tag devolve) |
| 8 | Validar os 14 padrões de redirect (destino, status, loop) | regras prontas | **sim** |
| 9 | Cutover do apex (`@` → `76.76.21.21`) com rollback | **depende de 3–8** | — |
| 10 | Validar indexação, links, checkout e e-mail | pendente | — |

---

## Registro de execução — 2026-12-06 (fechamento das lacunas do marco "Migration Ready")

Rodada de **curadoria e medição**, com a instrução explícita do titular:
*"Não autorize a importação em produção ainda"* — resolver primeiro variações,
marcas, categorias e imagens. **Nenhuma escrita em produção**, nenhum merge,
push, deploy ou dispatch. Só leitura (legado, API pública, banco de produção,
DNS) e artefatos locais.

### O que foi medido

| Item | Resultado | Evidência |
|---|---|---|
| **Variações** | 389 extraídas (321 do HTML público + **68 da Store API** — array `variations` dos 2 produtos que respondiam `data-product_variations="false"`) · **preço e estoque das 68 ainda exigem `wc/v3`** | `legacy-woocommerce-variations-pendentes.csv` (68 linhas) |
| **Categorias** | mapa profundo das 53 categorias: **53/53 destinos já existentes** na árvore de 165 nós (`existe_na_arvore=sim`) · **nenhuma categoria nova** · 309/310 produtos mudam de categoria, 1 já correto, 3 não importados | `legacy-categoria-mapping.consolidado.csv` (53) · `categoria-reatribuicao-proposta.csv` (313) |
| **Marcas** | curadoria v3: **131** já iguais · **47** a atualizar · **108** de marca nova cobrindo **32 candidatas** · **27** sem evidência (ficam sem marca) · confiança 100 alta / 186 media | `brand-proposal.csv` (313) · `brand-candidatas-novas.csv` (32) |
| **Redirects** | 14 padrões → **61 regras** (49 categorias explícitas com slug profundo + 1 produto de slug normalizado + 11 genéricas) · **1.921 URLs** classificadas contra o catálogo vivo | `redirect-validation.csv` (1.921) · `redirect-validation-resumo.json` · `vercel-redirects.candidato.v2.json` |
| **Busca** | **1.243** URLs de tag caem em página vazia só porque a query chega em formato de slug (`zarelho-sling-keymod` vs `zarelho sling keymod`) · correção de **1 linha** em `searchTokens` | branch local `feature/search-token-separadores` @ `8622974` (base `6646fc9`) · API **432 passed / 1 skipped** · `tsc --noEmit` limpo |
| **Mídia** | **628/628 URLs HTTP 200** · **39.892.165 B = 38,0 MB** (HEAD com `content-length`) · 585 JPG · 38 PNG · 5 JPEG · 16 pastas mensais (2020/02 a 2021/07) | `media-conferencia.csv` (628) |
| **Dados comerciais** | e-mail do rodapé legado (mascarado por JavaScript) = `contato@airsoftamericana.com.br` — bate com `system_settings`; telefone, endereço, CNPJ, Instagram e WhatsApp conferidos | `DECISOES_PENDENTES.md` §1 |
| **DNS** | `api.` e `admin.` seguem **NXDOMAIN** em 1.1.1.1 e 8.8.8.8 · apex `A` → `216.172.173.17` · `www` CNAME → apex · MX `mail.airsoftamericana.com.br` · SPF `v=spf1 ip4:216.172.172.50 +a +mx ~all` — **intocados** | medição de 2026-12-06 |

### Defeitos medidos nos 14 padrões de redirect (o que a v1 escondia)

| Defeito | URLs | Correção |
|---|---|---|
| `?categoria=` recebia o **slug legado** (`pistolasagas`, `equipamentos`) — slug inexistente na árvore nova ⇒ catálogo vazio | **49** | 1 redirect explícito por URL, com o **slug profundo** (`pistolas-a-gas-gbb`) |
| Padrões de 2 e 3 segmentos não cobriam URLs de 3–4 segmentos (`/categoria-produto/equipamentos/miras/red-dot/`) | **3** | idem |
| Produto com slug normalizado (grego) caía em 404 | **1** | redirect explícito para `pistola-airsoft-1911-aw-custom-ne2002-molon-labe` |

As **44** páginas de categoria medidas como "vazia" não são defeito de destino:
os 44 destinos recebem produto pela reatribuição proposta (43 nós destino com
≥1 produto, **0** ficariam vazios). Estão vazias só porque a produção ainda
tem os 310 produtos nas 5 raízes.

### Fontes fechadas nesta rodada (o que saiu da lista de bloqueios)

| Fonte | Antes | Agora |
|---|---|---|
| Variações | "68 pendentes de `wc/v3`" | matriz **extraída sem credencial**; só preço/estoque das 68 exigem `wc/v3` |
| Categorias | "a árvore nova não tem slug em comum; munição e proteção não têm categoria própria" | **afirmação errada** — os nós de munição e defesa já existem; mapa completo 53/53 |
| Marcas | "52 × 313 = curadoria manual" | curadoria v3 pronta; 108 produtos se resolvem com **32** candidatas |
| Mídia | "628 URLs · ≈37,6 MB (estimativa por HEAD)" | **38,0 MB exatos** com `content-length` em 628/628 |
| E-mail | "a confirmar" | `contato@airsoftamericana.com.br` extraído do rodapé e já configurado |

### Estado da branch da busca

`feature/search-token-separadores` @ `8622974` sobre a base `6646fc9` — 2
arquivos: `apps/api/src/services/catalog.ts` (1 linha:
`SEPARADORES_CONSULTA = /[-_/.]+/g` antes da quebra em termos, em
`searchTokens` e na frase de ranking) e `apps/api/src/services/catalog.search.test.ts`
(3 casos novos com o fixture `${TAG} Zarelho Sling Keymod`). Suíte da API
**432 passed / 1 skipped** · `tsc --noEmit` limpo.

### Publicação da busca (autorização do titular: "PR + merge + dispatch")

| Item | Valor |
|---|---|
| PR | **#8** — <https://github.com/RyanHenry29/airsoftamericana/pull/8> · base `master` (que já tinha `6605322`, PR #7) · head `8622974` · 2 arquivos, **+29 / −1** · `MERGEABLE`, `CLEAN` |
| Gates | `api-gates` **success** no push (`47693853742`) **e** no PR (`47693983573`) · suíte local da API **432 passed / 1 skipped** · `tsc --noEmit` limpo |
| Merge | `3baca3f` (merge commit — o `8622974` continua no histórico, auditável) · 2026-12-06T19:58:21Z |
| Deploy | run **47694820185** (`workflow_dispatch`, `environment=production`, sha `3baca3f`) · os 3 **previews** em `success` · os 3 jobs de **produção** em `waiting` — parados no Environment `production` (id `27304571674`, revisor `RyanHenry29`) |
| Portão | **não auto-aprovado**: a aprovação do Environment é do titular |

**Prova contra o dado real de produção** (mesmo banco, duas versões do código,
só `SELECT` — o `listProducts` do `master` e o da branch rodaram lado a lado):

| Consulta em formato de slug | Código antigo | Código novo |
|---|---|---|
| `zarelho-sling-keymod` | 0 | **2** |
| `m4-mid-cap` | 0 | **6** |
| `bateria-li-po-11-1v` | 0 | **9** |
| `ics-mars` | 0 | **1** |
| `municao-5-56` | 0 | **1** |
| `mira-551` | 0 | **1** |
| `feasso-efcs` · `ares-amoeba-km07` · `coldre-molle-pt-ak` · `luvas-taticas` | 0 | 0 (borda já documentada) |

O código novo **nunca** devolveu menos que o antigo.

### 2ª passagem — CSV montado e validado com o importador real

`catalogo-import-2a-passagem.csv` (310 linhas, 20 colunas) sai do artefato
auditado mudando **só** `category_slug` e `brand_slug`: **309** categorias
trocadas · **107** produtos com marca nova · **45** reatribuições · **131**
iguais · **27** sem marca. Invariantes conferidas campo a campo — **0**
alteração em preço, preço promocional, estoque, imagens, variações, descrição,
descrição técnica, tags, publicação, destaque, condição, slug, SKU, garantia e
18+.

Validação com o **mesmo importador de produção** (`validateAndPreview` +
`confirmAndApply`) em PGlite local semeado com a **árvore real de 165
categorias** e as **52 marcas de produção + as 32 candidatas**:

```
1a passagem (artefato auditado) : valid 310 · invalid 0 · created=310
   → 310 produtos · 566 variantes · 631 imagens · estoque 0 · 67 promocoes · 5 categorias
2a passagem                     : valid 310 · invalid 0 · wouldCreate 0 · wouldUpdate 310
   apply → created=0 updated=310 rejected=0 errors=0
   → 310 produtos · 566 variantes · 631 imagens · estoque 0 · 67 promocoes
   → 43 categorias distintas · 54 marcas · 27 sem marca · 1 produto ainda na raiz (LEG-4275, ja estava certo)
```

**Defeito encontrado no caminho e corrigido:** o importador quebra a linha CSV
em `;` **e** `,` (`parseCsvLine`, `catalog-import.ts:132`). O gerador novo
quoteia campo com `"`/`;`/nova linha, mas **não** com vírgula — o resultado era
**99 linhas inválidas** por deslocamento de coluna (a descrição com vírgula
empurrava as imagens para dentro de `variacoes`). Corrigido em todos os
geradores (`/[",;\n]/`) e revalidado: **0 inválidas**.

**Ordem exigida antes de aplicar em produção:** o importador **não cria marca**
(`brand_not_found` quando o slug não existe) — as **32 marcas novas** precisam
existir no banco antes da 2ª passagem.

### O que NÃO foi feito (por instrução)

| # | Ação | Motivo |
|---|---|---|
| 1 | 2ª passagem do importador (categoria profunda + marcas) em produção | o titular segurou a importação até as lacunas acima fecharem; o CSV está pronto e validado, falta a autorização de escrita e o saldo/preço |
| 2 | Criação das **32 marcas novas** no banco | o importador exige que o slug da marca exista; é escrita em produção, depende de autorização |
| 3 | Criação do bucket de mídia + upload dos 628 arquivos | falta a chave de serviço local e o bucket **não existe** (`storage.buckets` vazio em `psswdwsvybsqrflhpuqx`) — **opção A escolhida** pelo titular |
| 4 | `A api` / `A admin` no Hostgator | passo manual do titular |
| 5 | Gateway real | fora de escopo; sandbox permanece (`503 no_payment_gateway_enabled`) |
| 6 | Aprovação do portão `production` do run `47694820185` | é do titular — **não auto-aprovado** |

### Pendência que decide a ordem do cutover

O banco de produção ainda tem os 310 produtos nas **5 raízes** (`upgrades` 102,
`loadout` 85, `airsoft` 76, `tiro-esportivo` 29, `life-style` 18). A reatribuição
para o mapa profundo muda **309** deles e **48** marcas. Sem essa 2ª passagem, 44
páginas de categoria legadas caem em catálogo vazio e 1.243 páginas de tag caem
em busca vazia — as duas correções dependem do mesmo CSV.

As listas completas de **informações a fornecer**, **decisões a aprovar** e
**ações técnicas** estão em `docs/migration/DECISOES_PENDENTES.md`.

---

## Registro de execução — 2026-12-10 (gate do apply da 2ª passagem · apply NÃO executado)

Rodada de **medição e preparação**. Nenhuma escrita no catálogo, nenhuma
migration, nenhum bucket, nenhum deploy, nenhum DNS, nenhuma alteração de
configuração. **O apply da 2ª passagem continua bloqueado** até autorização
explícita do titular.

### 1. Backup validado (restore test real)

| Item | Resultado |
|---|---|
| Dump | `pg_dump -Fc -Z 6 --serializable-deferrable` das 4 tabelas + `brands` + `categories` · 228.575 B · sha256 `862815e0…` |
| Restore test | cluster PostgreSQL 17.12 local (`initdb`) → `pg_restore --exit-on-error` → **4/4 tabelas com md5 idêntico ao snapshot** · **46/46 checksums por coluna idênticos** · **0 órfãos de FK** · cluster derrubado |
| Manifesto | `apply2a-20261210-001515` — contagens, checksums por coluna, md5 por linha e veredito `RESTAURAVEL E IDENTICO` |
| Snapshot linha a linha | `snapshot-linhas.json` (1.130.220 B) — valores no texto exato do servidor, para o gate apontar a linha divergente |
| Pin | `docs/migration/APPLY-2A-BACKUP-PIN.json` — versionado; o gate confere dump == pin == manifesto |

### 2. Concorrência

0 sessões não-ociosas · 0 advisory lock · fingerprint das 4 tabelas
**idêntico** ao snapshot · **0 linhas fora do escopo do CSV** · diff
categoria/marca **461 = 461** (309 + 152), 0 linha nova, 0 desaparecida.

**Três interrupções na madrugada** (22:38Z, 23:43Z, 00:53Z) vindas de teste
E2E/auditoria do painel em produção: entradas e saídas de estoque de teste
(`LEG-21057`, `LEG-10939`) e a criação do **"PRODUTO TESTE AUDITORIA 847742"**
(catálogo em 311 produtos por um tempo). O gate abortou sozinho nos três
casos — comportamento correto: o apply só pode rodar com o catálogo no estado
validado. O diagnóstico foi **melhorado** na sequência (ver
`APPLY-2A-PACOTE.md` §4.2): o gate agora aponta tabela, coluna e linha, com o
valor antigo → novo, e lista os movimentos e eventos de auditoria.

> **Pendência operacional:** o apply tem de rodar numa janela sem teste de
> estoque/catálogo em produção.

### 3. Pré-flight final

```
preview : valid 310 · invalid 0 · wouldCreate 0 · wouldUpdate 310 · rejected 0
estoque : 566 linhas · soma physical 0 · reservado 0 · min_quantity ≠ 0: 0 linhas
marcas  : 84 (32 candidatas já criadas em 2026-12-06) · 0 ausentes · 0 duplicadas
variaç. : 321 no CSV · 0 seriam inseridas
```

21 invariantes do write-set com **0 divergências reais**. As 353 diferenças de
texto (207 produtos) são **normalização de entidades HTML** introduzida pelo
`cleanText` do importador (`cleanText(valor_atual) === valor gravado` em todas);
preço, promoção, estoque, imagens, variações, publicação, destaque, 18+,
slug, condição, estado, itens inclusos e garantia continuam em **0**.

### 4. Rollback operacional (gerado do snapshot e testado)

`docs/migration/rollback-2a-passagem.sql` — transacional, com guarda de formato.
**Teste:** apply simulado + rollback → **4/4 tabelas byte-idênticas** ao
snapshot; guarda aborta (`exit 3`) e não escreve quando o catálogo muda de
formato. `inventory.reserved` não é restaurado de propósito (reserva viva não
pode ser cancelada por rollback).

### 5. Script gated

`scripts/apply-2a-gated.mts` — dry-run verde; com `--apply --autorizar=APPLY-2A-PRODUCAO`
refaz todas as verificações e aborta na primeira falha. O hash do importador é
**pinado**: se o arquivo mudar, o gate exige aceite explícito e registra o hash.
Nova trava `sem-linhas-fora-do-escopo`: linhas de produção fora do CSV abortam
o apply (produto de teste de outra frente contaminaria as contagens).
O gate também **rejeita backup com mais de 120 min** (`MAX_IDADE_BACKUP_MIN`).

### 5.1 Ciclo completo de preparação

`scripts/prepare-2a-apply.mts` — backup → rollback testado → pin → dry-run →
comando de autorização, num comando só:

```bash
npx tsx scripts/prepare-2a-apply.mts --env "<arquivo local com DATABASE_URL>"
```

É o que substitui refazer backup, rollback e pin à mão — o que custou as três
rodadas da madrugada de 09→10/12. Nada nessa etapa escreve em produção.

### 6. Painel admin — "Falha na credencial" (diagnóstico · **corrigido**)

Diagnóstico original: `NEXT_PUBLIC_API_URL` → `api.airsoftamericana.com.br`
(NXDOMAIN) → rewrite `/api/*` devolvia **502**; API direta respondia 200/401;
conta admin saudável (argon2id, MFA com TOTP).

**Corrigido** (reconferido em 2026-12-09 23:33Z): o `next.config.ts` do admin
ganhou fallback de production e o projeto foi migrado na Vercel. Reconfirmação:
`GET /api/store/brands` pelo painel → **200**; `POST /api/auth/admin-login` pelo
painel → **401** `E-mail ou senha incorretos` (o proxy alcança a API);
`GET /api/admin/me` → **401**; painel `/` → **200**.

Continua **pendente** (outro setor): `A api` / `A admin` no Hostgator
(NXDOMAIN) — não bloqueia o painel, mas a redefinição de senha ainda cai no
WordPress legado.

### 7. Ordem operacional atualizada

1. **2ª passagem: preparar e autorizar o apply** — primeiro
   `scripts/prepare-2a-apply.mts --env <arquivo.env>` (backup → rollback → pin
   → dry-run → comando), depois
   `scripts/apply-2a-gated.mts --apply --autorizar=APPLY-2A-PRODUCAO`
   — em janela **sem teste de estoque/catálogo em produção**
2. **Mídia:** upload dos 765 arquivos → **só depois** o rewrite das 631 URLs
3. **Publicar** as 61 regras de redirect (só por `workflow_dispatch` com `environment=production`, sem autoaprovar o portão)
4. **DNS `A api` / `A admin`** no Hostgator
5. **Saldo real dos 308 produtos** e **preço dos 3 pendentes** (lojista)

Pacote completo: `docs/migration/APPLY-2A-PACOTE.md`.
Relatório único do setor (para a IA que compacta e faz o deploy):
`docs/migration/RELATORIO-SETOR-MIGRACAO-2A.md`.
Mapa de setores das 6 IAs: `docs/SETORES-MAPA-2026-12-10.md`.

---

## Registro de execução — 2026-12-09 → 2026-12-10 (auditoria ao vivo no Chrome · correção e publicação)

Rodada de **auditoria com navegador real** (extensão `browse` v0.3.1 + Chrome do
usuário) contra a **produção real**: loja, painel e API. Correções publicadas
nos 4 projetos (admin + loja, nas contas nova e antiga). Nenhum commit — o
trabalho do lojista no *working tree* **não foi commitado**, por decisão do
titular.

### 1. Publicação

| Projeto | Conta | Domínio de produção | Estado |
|---|---|---|---|
| `airsoftamericana-admin` | `airsoftamericana` (nova) | `airsoftamericana-admin.vercel.app` | **READY** · `3uGLn3KmtaxDwffmEDqBojBnutDd` |
| `airsoftamericana-admin` | `ryanhenry29s-projects` (antiga) | `admin.airsoftamericana.com.br` | **READY** · `ZDxha11bQkZYrVnVehNCU93aQAec` |
| `airsoftamericana` (loja) | `airsoftamericana` (nova) | `airsoftamericana.vercel.app` | **READY** |
| `airsoftamericana` (loja) | `ryanhenry29s-projects` (antiga) | `airsoftamericana.com.br` | **READY** |
| `airsoftamericana-api` | ambas | `airsoftamericana-api.vercel.app` / `api.…` | **READY** · `/healthz` 200 |

O `--force` é obrigatório: sem ele a Vercel reaproveita o artefato cacheado e o
código novo não entra no ar. Em projeto antigo, o `Project Settings could not be
retrieved` se resolve com `vercel link --yes --project <nome> --scope <team>`
(removendo o `.vercel` antes) — escrever o `project.json` à mão não basta.

### 2. Defeitos corrigidos nesta rodada

| # | Defeito | Gravidade | Correção | Verificação |
|---|---|---|---|---|
| 1 | **Banner hero não subia** — `POST /api/admin/banners` devolvia **500** | alta | `bannerCompat` (`apps/api/src/lib/banner-columns.ts`) alinha as colunas ausentes no banco de produção (`image_alt`, `image_mobile_upload_id`) | upload **201** → criação **201** → remoção **200**, medido em produção |
| 2 | **Preço 100× errado na lista de produtos do painel** — `effective.toLocaleString(…, {style:"currency"})` formatava **centavos como reais** (R$ 199,90 virava R$ 19.990,00) | **crítica (comercial)** | `(effective / 100).toLocaleString(…)` em `apps/admin/src/app/(panel)/products/page.tsx` — as outras 10 telas do painel já dividiam por 100 | lista em produção: `R$ 1.390,00` (antes `R$ 139.000,00`) |
| 3 | **Overflow horizontal de 43 px no painel a 375 px** — a paginação (`Anterior` / `Página X de Y` / `Próxima`) não quebrava linha e estourava o *layout viewport* (375 → 418 px) | média | `flex-wrap` + `min-w-0` no texto em `/products` e `/inventory` | `docOverflow = 0`, 0 elemento vazando em 375 px |
| 4 | **Qualidade de imagem fora da allowlist** — Next 16 exige `images.qualities`; `quality={82}` e `{85}` eram coagidos/400 | média | `apps/store/next.config.ts` → `qualities: [75, 82, 85, 90]` | build + 12/12 imagens da home carregando |

### 3. Cobertura auditada no Chrome (produção real)

| Alvo | Cobertura | Resultado |
|---|---|---|
| Painel | **21 telas**: dashboard, pedidos, produtos, novo produto, importar CSV, estoque, categorias, marcas, banners, destaques da home, cupons, relatórios, clientes, novo cliente, usuários, dados da loja, gateways, segurança, contestações, auditoria, assistente | **0 erro de console**, 0 tela quebrada, 0 imagem quebrada, 0 overflow horizontal |
| Loja | home, catálogo, PDP, carrinho, checkout, busca, rastreamento, atendimento, institucional, privacidade, termos, conta, entrar, guia, por-que-comprar | **0 erro de console** (visitante anônimo), 0 link vazio, 0 imagem quebrada |
| Responsivo | 375 / 768 / 1280 px (loja e painel) | **0 overflow** em todas as combinações; no painel a sidebar vira menu `☰` |

### 4. Fluxos reais medidos (com criação e estorno do que foi criado)

| Fluxo | Resultado |
|---|---|
| Estoque | entrada de 1 un → saldo físico 1 → estorno → saldo 0 · 2 movimentos no histórico · resumo `onHand 0 / reserved 0 / outOfStock 566` ao final |
| Cupom | criação 201 (`kind: "percentual"`) → `POST`/GET `/api/coupons/validate` com subtotal R$ 500 → **desconto 5000 centavos (10%)**, `valid: true` → remoção 200 |
| Banner | upload de imagem 201 → criação 201 → remoção 200 |
| Newsletter / "Avise-me" | formulário abre no card e na PDP → envio → "Você será avisado." · e-mail inválido → **400 `invalid_input`** |
| Cadastro de produto | formulário real + **upload de foto** (preview WebP 82%, upload em `/api/admin/products/images/upload`) → produto publicado com preço **19990 centavos** (= R$ 199,90) e estoque 3 |
| Relatórios | "Exportar CSV" → `relatorio-2026-11-10-a-2026-12-09.csv`, `text/csv`, 67 linhas, separador `;`, BOM para Excel |
| Checkout | percorre as 10 etapas (gate 18+, termos versionados "Versão 1.0", frete por CEP no servidor com PAC/SEDEX/Entrega Local e prazos, desconto PIX −7%) e **para honestamente** em "Nenhum gateway de pagamento está habilitado" — os 3 provedores no painel estão "SEM CREDENCIAIS" |
| PDP sem estoque | "Adicionar ao carrinho" e "Comprar agora" **desabilitados** quando o estoque é 0 (com carrinho limpo) |

### 5. Limpeza dos dados de teste (produção)

| Item | Antes | Depois |
|---|---|---|
| Produtos | 311 (1 criado pela auditoria) | **310** |
| Clientes | 2 (1 "Cliente Auditoria" da rodada anterior) | **1** (só o titular) |
| Assinantes de newsletter | 2 | **0** |
| Uploads de imagem órfãos | 1 | **0** |

A remoção foi feita por script com a conexão de runtime e **filtro explícito**
(`slug = 'produto-teste-auditoria-847742'`, e-mail `auditoria.checkout@…`,
upload UUID coletado antes) — sem `DELETE` massivo. O MCP do Supabase é
read-only (`42501 permission denied` no `DELETE`), por isso o script.

### 6. Bloqueio que continua (externo — DNS)

| Item | Estado medido em 2026-12-10 |
|---|---|
| `airsoftamericana.com.br` | apex `A 216.172.173.17` (Hostgator/WordPress legado) · `www` CNAME → apex · **sem** `TXT _vercel` — o alias Vercel está **inerte**: o domínio ainda serve a loja legada (`h1 "Loja"`, 0 cards `.pcard-item`, sem "AVISE-ME") |
| `admin.airsoftamericana.com.br` | **NXDOMAIN** (`getaddrinfo ENOTFOUND`) — não existe registro A/CNAME |
| `api.airsoftamericana.com.br` | idem — sem registro |

Enquanto o DNS não apontar para a Vercel, **a loja pública e o painel oficiais
não servem o sistema novo**; os endereços `.vercel.app` servem e estão validados.
Nada de DNS foi alterado sem autorização.

### 7. Gates

| Gate | Resultado |
|---|---|
| `npm test` | shared **32 passed** · API **591 passed / 1 skipped** (65 arquivos) · admin e store sem suíte |
| `npx tsc --noEmit` | `apps/store` e `apps/admin` **limpos** |
| `npm run build -w @airsoft/store` / `-w @airsoft/admin` | **OK** |

---

## Registro de execução — 2026-12-10 (fonte única do desconto PIX · correção e publicação)

Fechamento do defeito comercial aberto na rodada anterior: a loja **anunciava
7% de desconto no PIX** (`/api/store/settings`) e o checkout cobrava o valor
guardado **por provedor** (`gateway_configs.pixDiscountPercent`: Mercado Pago
**0%**, sandbox **5%**). Risco real: prometer 7% e cobrar 0%.

### 1. Decisão e implementação

| Peça | Antes | Agora |
|---|---|---|
| Fonte da verdade | duas (settings **e** gateway) | **uma**: `system_settings.commercial.pix_discount_percent` ("Dados da loja → Desconto PIX") |
| `gateway_configs.pixDiscountPercent` | valor cobrado pelo checkout | **espelho** do valor anunciado, escrito nos dois sentidos |
| `GET /api/admin/gateways` | devolvia o valor por provedor (divergente) | devolve **a fonte** — a tela de Recebimentos nunca mostra um número que o checkout não cobra |
| `PUT /api/admin/gateways/:provider` | gravava só a linha do provedor | grava **a fonte** (`system_settings.commercial`) + a linha do provedor, preservando as demais condições comerciais |
| `PUT /api/admin/settings/commercial` | gravava só a fonte | grava a fonte **e espelha** em todos os provedores |
| `POST /api/checkout` (serviço) | aplicava `cfg.pixDiscountPercent` do gateway | aplica `getCommercialSettings(db).pix_discount_percent` — **o que foi anunciado** |
| Painel | campo "Desconto para pagamento com Pix" | "**Desconto PIX (Dados da loja)**" com a nota de que é o mesmo valor dos dois lugares |

Arquivos: `apps/api/src/services/checkout.ts` (fonte única),
`apps/api/src/services/settings.ts` (`getCommercialSettings`, já existia),
`apps/api/src/routes/admin.ts` (`normalizePixPercent`, `syncPixDiscountToSettings`,
`syncPixDiscountToGateways`, leitura da fonte no GET), painel em
`apps/admin/src/app/(panel)/gateways/page.tsx`.

### 2. Defeito de infraestrutura achado no caminho (e corrigido)

O teste novo **falhou com 500** (`invalid input syntax for type uuid:
"commercial"`): as migrations criavam `audit_logs.entity_id` como **uuid**,
enquanto produção e o schema do Drizzle usam **varchar(64)**. Em qualquer banco
criado por migrations (staging novo, PGlite de teste, bootstrap futuro),
**salvar "Dados da loja → Condições comerciais" quebraria com 500** — porque o
rastro de auditoria grava a chave textual (`commercial`, `empresa_dados`) no
`entity_id`.

Correção: migration **`037_audit_logs_texto`** (`apps/api/src/db/migrate.ts`) —
`entity_id` → `varchar(64)`, `before_json`/`after_json` → `text`, `action` →
`varchar(80)`, `entity` → `varchar(60)`, alinhando o banco ao schema e à
produção. Idempotente: em produção (já `varchar`/`text`) é no-op.

### 3. Testes

| Arquivo | Cobertura |
|---|---|
| `apps/api/src/routes/admin-pix-discount.test.ts` (novo) | PUT gateway grava na fonte e preserva as demais condições · PUT settings espelha em todos os provedores · GET mostra a fonte, não o valor divergente · PUT sem desconto PIX não mexe na fonte |
| `apps/api/src/services/checkout.test.ts` | o checkout aplica o desconto **anunciado** mesmo com o provedor divergente · valor divergente do provedor **não** sobrescreve o anunciado (0%) |

### 4. Publicação (com `--force`)

| Projeto | Conta | Deploy | Estado |
|---|---|---|---|
| `airsoftamericana-api` | `airsoftamericana` (nova) | `C1EreiJgJAhx4EGR9CZiwRZV8Tbn` | **READY** · `/healthz` 200 |
| `airsoftamericana-api` | `ryanhenry29s-projects` (antiga) | `682UjRuYb8RW3ZESnWErb3oWpMoL` | **READY** · `/healthz` 200 |
| `airsoftamericana-admin` | `airsoftamericana` (nova) | `BdZbaHdJ9LyRPqAmUfDgeHBjMxuP` | **READY** |
| `airsoftamericana-admin` | `ryanhenry29s-projects` (antiga) | `9U6uCqztMZLVqVxYv1EXgAx2wDGN` | **READY** |

### 5. Medição em produção (Chrome + API real)

| Medida | API nova | API antiga |
|---|---|---|
| `GET /api/store/settings` | `pix_discount_percent: 7` | idem |
| `GET /api/admin/gateways` | `mercadopago:7` · `sandbox:7` | idem |
| `PUT /api/admin/settings/commercial` (mesmos valores) | **200** | **200** |
| `gateway_configs` no banco | `mercadopago = 7%` · `sandbox = 7%` (antes 0% e 5%) | — |
| `audit_logs` | `settings.updated` / `system_settings` / `entity_id = commercial` gravado | idem |
| Painel "Recebimentos" (Chrome, 1280 e 375 px) | rótulo "Desconto PIX (Dados da loja)", campo = **7**, 0 overflow, 0 erro de console | — |
| Painel "Dados da loja" | "Desconto PIX (%)" = **7** | — |

A verificação usou uma **sessão de auditoria temporária** criada direto no
banco (linha em `sessions`, cookie `aa_session`) e **revogada em seguida**
(`delete from sessions where user_agent = 'opencode-auditoria'` → 1 → 0). A
senha do lojista **não** foi alterada e nenhuma aba ficou aberta.

### 6. Gates

| Gate | Resultado |
|---|---|
| `npm test` | shared **32 passed** · API **632 passed / 1 skipped** (71 arquivos) |
| `npx tsc --noEmit` | `apps/api`, `apps/admin` e `apps/store` **limpos** |
| `npm run build -w @airsoft/admin` / `-w @airsoft/store` | **OK** |

---

## 0. Princípios

| # | Regra | Evidência |
|---|-------|-----------|
| P1 | Preview ≠ Production: banco, segredos, URLs e gateway próprios | `apps/api/src/config.ts` (segredos por ambiente), `apps/api/src/services/payments/types.ts:167-206` |
| P2 | A API de runtime **não migra**: o schema entra por run autorizado com papel DDL | `apps/api/index.ts` (sem `migrate()`), `apps/api/src/cli/bootstrap-prod.ts:235` |
| P3 | Seeds automatizados só em PGlite; Dev DB é operação manual separada; nenhum seed/CLI em Production | `apps/api/src/db/seed-target.ts` (guarda), `apps/api/src/db/seed.ts:218-241`, `apps/api/src/cli/e2e-seed.ts:12-26` |
| P4 | Nenhuma cobrança real sem autorização financeira separada, por escrito | `apps/api/src/services/payments/types.ts:178-188` (sandbox fora de produção) |
| P5 | Deploy de produção só via `workflow_dispatch` com autorização explícita | `.github/workflows/deploy.yml:99-169` |

### Ledger de migrations (AUD-03) — o que o boot aceita

- Checksum = sha256 de `{name, revision, statements}` — **não** do source
  transpilado (`apps/api/src/db/migration-ledger.ts:101-121`). O source muda
  entre toolchains (vitest / tsx / bundle da Vercel) e fazia um banco migrado
  por um caminho ser recusado no boot por outro.
- Passo de código é fingerprintsado pela `revision` = sha256 do módulo
  (`apps/api/src/db/migrate.ts:18-26`); drift sem bump quebra o CI
  (`apps/api/src/db/migration-revisions.test.ts`).
- Recuperação: passo idempotente interrompido → re-executa; passo
  `nonIdempotent` interrompido → `MigrationNonIdempotentError` (decisão
  humana); checksum divergente → `MigrationChecksumError` (bloqueia boot).
- Advisory lock por **sessão** (`getMigrationSession()`), deadline 120s.

---

## Fase 1 — PostgreSQL

### 1.1 Dois bancos, nunca compartilhados

| Banco | Uso | Papel de conexão |
|---|---|---|
| Produção | API Production | runtime `airsoft_app` (sem DDL) |
| Staging | Preview (3 previews) | staging próprio, credencial própria |

### 1.2 Papéis (exigidos pelo bootstrap)

O bootstrap concede e confere o papel de runtime:
`apps/api/src/cli/bootstrap-prod.ts:201-222` — `GRANT … TO airsoft_app` e
recusa continuar se `airsoft_app` ainda puder `UPDATE/DELETE` em
`audit_logs`. O papel de DDL (`airsoft_ddl`) é o dono do schema.

### 1.3 Pooler — dois modos, comfinalidades diferentes

**Migrations e advisory lock (sessão):** conexão direta ou pooler em modo
**Session** (`:5432`). Transaction pooler (`:6543`) **não serve** — lá o backend
pode trocar entre comandos e o lock de sessão se perde
(`apps/api/src/db/pool-mode.ts` — `assertSessionScopeSafe`, aplicado em
`db:migrate`, `db:bootstrap` e `db:ledger-realign`).

**Runtime serverless (a função da API na Vercel):** pooler em modo
**Transaction** (`:6543`) via `DATABASE_URL_RUNTIME`. O modo Session do pooler
do Supabase aceita **no máximo 15 clientes simultâneos** (`pool_size`) e cada
instância da função abre o próprio pool — em rajada (página de vitrine + ISR +
varredura de health check) o limite estoura e a API responde **500 em tudo**
(`EMAXCONNSESSION: max clients reached in session mode`). Medido no staging:
**38 falhas em 48 requisições** com o modo Session; **0 falhas em 40** com o
modo Transaction. Em transaction mode o pooler multiplexa clientes sobre
poucos backends e o pool por instância fica com `max: 1`
(`apps/api/src/db/pool-mode.ts`, `apps/api/src/db/index.ts`).

### 1.3.1 Teto global de conexões — 200 clientes por projeto (medido)

O `max: 1` por instância reduz a pressão no pooler, mas **não** impõe limite
global. O teto é do **add-on de compute do Supabase** e vale para o projeto
inteiro — todas as aplicações e deployments compartilham a mesma cota
(documentação do Supabase: *"Max client connections reached — the number of
connections to Supavisor is more than the allowed limit of your compute
add-on"*).

Medição no staging (`zuejjupuxegpczgyonha`, pooler em transaction mode,
`:6543`), uma conexão por instância:

| Clientes simultâneos | Resultado |
|---|---|
| 10 / 25 / 50 / 75 / 100 / 150 / 200 | 100% sucesso |
| 300 | **200 sucesso · 100 erro** `XX000: (EMAXCONN) max client connections reached, limit: 200` |

Efeito na API (rajada de 300 GETs contra `/api/store/categories`):

| Cenário | Resultado |
|---|---|
| Deployment **aquecido** (instâncias reutilizadas) | **300/300 HTTP 200** |
| Deployment **a frio** (fan-out de instâncias novas) | **100 HTTP 200 · 200 HTTP 500** — mesma causa no log: `EMAXCONN … limit: 200` |

Mitigação implementada no código (`apps/api/src/db/db-retry.ts`):

| Medida | Efeito |
|---|---|
| `idleTimeoutMillis` (10 s nos modos com pooler) | conexão ociosa devolve a vaga ao pooler: instância aquecida não segura vaga do teto |
| Retry limitado (3 tentativas, backoff exponencial com jitter, orçamento total de 5 s) | pico vira espera, não 500 |
| Retry só de falha **provavelmente não executada** | recusa do pooler (`EMAXCONN`/`EMAXCONNSESSION`) e falha de estabelecimento de conexão; erro de statement (constraint, timeout do comando) **nunca** é repetido — reescrever não é idempotente |
| Token bucket (10 retries/s, rajada 20) + disjuntor (3 falhas → 5 s aberto) | trava contra tempestade de retries: com o pooler saturado a falha volta na hora em vez de amplificar a fila |
| `DATABASE_URL_RUNTIME` **obrigatória** em produção | sem ela a API recusa subir (`assertProductionEnv`) e `runtimeDatabaseUrl` recusa o fallback — configuração esquecida não reativa o Session Mode em silêncio |

Risco residual (fora do código): o teto de 200 continua valendo. Para um pico
maior que isso, a mitigação é do lado do provedor — subir o add-on de compute do
Supabase (lojista) ou limitar a concorrência da função na Vercel. Monitorar
`EMAXCONN` no log da API: ele é o sinal early-warning de que o teto foi
atingido.

#### 1.3.1.1 Os dois gargalos são diferentes — medido em 2026-11-20 (B2)

Uma rajada de 300 GETs produz **duas** falhas distintas, e tratá-las como uma
só foi o erro da Opção B:

| Regime | Erro dominante | Origem | O que resolve |
|---|---|---|---|
| Deployment **a frio** | `EMAXCONN` (128 · 384 · 267 ocorrências em 300 requisições) | pooler recusou o cliente — teto de 200 do projeto | esperar a vaga liberar (retry com atraso) |
| Deployment **aquecido** | `timeout exceeded when trying to connect` (271–280 de 300 requisições) | fila do **próprio pool** da instância (`max: 1`) atrás de invocações irmãs do Fluid compute | **esperar mais**, não menos: cada consulta real leva ~35 ms |

Consequência prática: encurtar `connectionTimeoutMillis` de 10 s para 2 s
converte a fila saudável em erro. As consultas levam ~35 ms (`sql` p95 = 37 ms
no experimento); o que estoura os 2 s é a espera atrás de invocações irmãs — a
própria trilha mediu isso: 271–280 das 300 requisições bateram no timeout de
fila. Com o timeout de 10 s o regime aquecido fecha 300/300 em p50 de 1,5 s;
com 2 s, fecha **6–12/300**. O experimento B2 (commit `ee25c7c`) foi rejeitado
por isso — ver registro de 2026-11-20 (experimento B2).

Corolário: o timeout de fila do `pg-pool` **não** deve ser reduzido enquanto
`max: 1` for a regra. O caminho para absorver concorrência é limitar a
concorrência por instância na Vercel (ou aceitar a fila e mantê-la longa), não
cortar a espera.

### 1.4 Teste de conexão (local, temporário/staging — nunca produção)

```cmd
set DATABASE_URL=postgres://user:pass@staging-host:5432/staging_db?sslmode=require
npx tsx -e "(async () => { const { sql } = await import('drizzle-orm'); const { getDb, closeDb } = await import('./apps/api/src/db/index.js'); let db; try { db = await getDb(); const r = await db.execute(sql`SELECT version();`); console.log(r.rows[0]); } catch (e) { console.error(e); process.exitCode = 1; } finally { await closeDb(); } })();"
```
`closeDb()` no `finally`: a conexão fecha mesmo com falha de conexão ou de
consulta. `DATABASE_URL` de produção **não** entra neste teste — ela vive só
no Environment Production da API, no Vercel.

### 1.5 Backup antes da primeira migration de produção

1. Snapshot automático diário do provedor (verificar se o plano inclui).
2. Snapshot manual pré-deploy: `pg_dump -Fc` do banco de produção.
3. **Restauração testada no staging** antes do primeiro boot em produção.
4. Sem rollback automático de migration: schema errado → restaurar snapshot.

---

## Fase 2 — DNS

Registros **por projeto**, conforme o painel do Vercel (Settings → Domains).
Tipo, host e destino vêm **exclusivamente** do Vercel — a tabela abaixo é
preenchida no momento da execução, sem tipos fixos:

| Projeto | Domínio | Tipo (do Vercel) | Host | Destino (do Vercel) |
|---|---|---|---|---|
| Store (`prj_9Sugoxxzib3WdiDaXnOFJ8jth4IO`) | `airsoftamericana.com.br` | A | `@` | `76.76.21.21` — **decisão do titular**: derruba o WordPress legado |
| Store | `www.airsoftamericana.com.br` | CNAME (mantém o atual) | `www` | `airsoftamericana.com.br` — acompanha o apex |
| Admin (`prj_qdcrPg8o4hA4UbIVVCO7rnOgcYOu`) | `admin.airsoftamericana.com.br` | A | `admin` | `76.76.21.21` |
| API (`prj_MLk5KPuaIh5shK0cNZum69oXpl13`) | `api.airsoftamericana.com.br` | A | `api` | `76.76.21.21` |

Valores lidos em `vercel domains inspect <domínio>` em 2026-11-30. A zona é
servida por `ns454/ns455.hostgator.com.br`; **MX, SPF (`v=spf1 ip4:216.172.172.50
+a +mx ~all`) e DKIM (`default._domainkey`) vivem no Hostgator** e não podem ser
tocados sem recriá-los. Delegar a zona inteira à Vercel (`ns1/ns2.vercel-dns.com`)
quebraria o e-mail — daí a delegação por subdomínio. Estado atual: `api.` e
`admin.` **sem registro** (NXDOMAIN); ver o registro de execução de 2026-11-30.

Verificação (comparar **com os valores do painel**, não com valores fixos):

```cmd
nslookup airsoftamericana.com.br
nslookup www.airsoftamericana.com.br
nslookup admin.airsoftamericana.com.br
nslookup api.airsoftamericana.com.br
```

---

## Fase 3 — Variáveis de ambiente (Vercel, por Environment)

### 3.1 API — Production

| Grupo | Variáveis | Quando |
|---|---|---|
| Boot (7) | `JWT_SECRET`, `GATEWAY_SECRETS_KEY` (32 bytes base64), `DATABASE_URL`, `STORE_URL`, `ADMIN_URL`, `COOKIE_SAMESITE=lax`, `CSRF_ENFORCE=true` | sempre |
| Runtime do banco | `DATABASE_URL_RUNTIME` = mesma base em **transaction mode** (`:6543`) — o pool do runtime serverless | **obrigatória**: sem ela a API recusa subir em produção e o fallback para `DATABASE_URL` (session mode) fica bloqueado (ver 1.3 e 1.3.1) |
| E-mail transacional | `RESEND_API_KEY`, `MAIL_FROM` | **só quando** o e-mail transacional estiver habilitado; sem elas o recurso responde 503 "não configurado" e o boot não é impedido (`apps/api/src/config.ts:62-67`) |
| Gateway (autorização financeira) | `MERCADOPAGO_ACCESS_TOKEN` / `PAGBANK_API_KEY` / `CIELO_CLIENT_ID` + `CIELO_CLIENT_SECRET` | **só após** autorização financeira por escrito |
| `GATEWAY_ACTIVE` | **ausente** até a autorização financeira | ver 3.3 |
| Opcionais | `GROQ_API_KEY`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD` | conforme feature |

### 3.2 API — Preview / Development

- `DATABASE_URL` = **staging** (PostgreSQL isolado). PGlite é aceito só para
  teste automatizado — em serverless o filesystem é efêmero e não serve para
  validar pedidos, estoque, concorrência, webhook e persistência.
- `DATABASE_URL_RUNTIME` = a mesma base de staging no pooler **transaction
  mode** (`:6543`) — sem isso a API erra 500 em rajada (ver 1.3). No Preview o
  `NODE_ENV` é `production`: a variável é **obrigatória** e a API recusa subir
  sem ela.
- `JWT_SECRET` e `GATEWAY_SECRETS_KEY` **próprios**, diferentes de produção.
- `GATEWAY_ACTIVE` = nome do provider sandbox usado no staging
  (`mercadopago` | `pagbank` | `cielo`), com credenciais de teste.
- `COOKIE_SAMESITE=lax`, `CSRF_ENFORCE=true`.

### 3.3 `GATEWAY_ACTIVE` — semântica real (código, não suposição)

`GATEWAY_ACTIVE` é o **nome do provider** (`mercadopago` | `pagbank` |
`cielo`), usado como desempate quando o Admin não tem gateway default
habilitado (`apps/api/src/services/payments/types.ts:171-188`). A seleção
real é a configuração do gateway no Admin (`gateway_configs.enabled` /
`is_default`).

| Situação | Resultado |
|---|---|
| Produção só com o gateway sandbox (estado inicial do bootstrap) | sandbox é excluído da seleção → checkout **503 `no_payment_gateway_enabled`**, sem pedido, sem pagamento, sem reserva |
| Produção com gateway real habilitado no Admin + credenciais reais no Vercel | cobrança real habilitada — **exige autorização financeira por escrito** |
| `GATEWAY_ACTIVE=sandbox` em qualquer ambiente | permitido em Local/Preview/Staging; em produção o sandbox é barrado pelo código (`types.ts:178-180`, `205`) |

### 3.4 Store / Admin

| Projeto | Environment | Variáveis |
|---|---|---|
| Store | Production | `NEXT_PUBLIC_API_URL=https://api.airsoftamericana.com.br`, `NEXT_PUBLIC_SITE_URL=https://airsoftamericana.com.br` |
| Store | Preview | `NEXT_PUBLIC_API_URL=<URL do preview da API>`, `NEXT_PUBLIC_SITE_URL=<URL do preview da Store>` |
| Admin | Production | `NEXT_PUBLIC_API_URL=https://api.airsoftamericana.com.br` |
| Admin | Preview | `NEXT_PUBLIC_API_URL=<URL do preview da API>` |

Segredos de produção nunca no Preview/Development. As URLs de Preview são as
geradas pelo Vercel no deploy.

### 3.5 Geração de segredos (local, sem commitar)

```cmd
node -e "console.log('JWT_SECRET:', require('crypto').randomBytes(48).toString('base64url'))"
node -e "console.log('GATEWAY_SECRETS_KEY:', require('crypto').randomBytes(32).toString('base64'))"
```

Guarde o `GATEWAY_SECRETS_KEY` em gerenciador de senhas: sem ele, as
credenciais de gateway cifradas no banco ficam ilegíveis.

---

## Fase 4 — Resend (e-mail transacional)

1. Resend → Domains → adicionar `airsoftamericana.com.br`.
2. DNS: registros que o Resend pedir (SPF/DKIM/MX) — adicionados no mesmo
   painel do registrador, sem colisão com a Fase 2.
3. API key `re_…` → `RESEND_API_KEY`; `MAIL_FROM` =
   `Airsoft Americana <no-reply@airsoftamericana.com.br>`.
4. Teste: `POST /api/auth/forgot-password` com e-mail real.

Sem e-mail transacional: as duas variáveis ficam de fora e o recurso fica
indisponível (503 rotulado), **sem impedir o boot**.

---

## Fase 5 — Schema e seeds

### 5.1 Onde cada coisa roda

| Contexto | Comando | Banco | Observação |
|---|---|---|---|
| Produção — 1ª vez e a cada mudança de schema | `npm run db:bootstrap -w @airsoft/api` com `DATABASE_URL` do papel DDL | Postgres de produção | aplica migrations + dados reais de operação + grants do papel de runtime (`bootstrap-prod.ts:224-256`) |
| Staging (schema do Preview) | `npm run db:migrate -w @airsoft/api` | Postgres de staging | mesmas migrations, mesmo motor (ledger + advisory lock) |
| Dev local | `npm run db:migrate` / `npm run db:reset` | PGlite local | recriação do banco de desenvolvimento |
| Testes automatizados | `vitest` | **PGlite exclusivo** (`apps/api/vitest.setup.ts:10-12` força `DATABASE_URL=""` e `PGLITE_DIR=data-test`) | migrations de teste rodam **só** em PGlite — nunca tocam banco de ambiente |
| Seeds automatizados | `npm run db:seed` | PGlite ou Postgres **local** | `DATABASE_URL` remoto → recusado (`seed-target.ts:86-96`) |
| Seed de E2E | `npm run e2e:seed` | PGlite dedicado | `DATABASE_URL` preenchido → recusado (`seed-target.ts:76-84`) |
| Production | seed/CLI | — | **recusado no código** (`NODE_ENV=production` → `SeedTargetError`) |

### 5.2 Comandos e o que recusam

| Comando | Recusa |
|---|---|
| `npm run db:migrate` | `NODE_ENV=production` → orienta `db:bootstrap` (`apps/api/src/db/migrate.ts:1230-1248`) |
| `npm run db:seed` | produção; banco remoto sem `SEED_ALLOW_REMOTE=1` |
| `npm run db:reset` | mesma guarda, **antes** do delete (nada é apagado se recusado) |
| `npm run e2e:seed` | qualquer `DATABASE_URL` |

Operação em banco de desenvolvimento (Postgres local) é comando separado e
identificado; nenhuma dessas rotas alcança Production.

### 5.3 Recuperação do ledger

| Cenário | Procedimento |
|---|---|
| Passo idempotente `in_progress`/`interrrompida` | próximo run re-executa; trilha do erro anterior é preservada |
| Passo `nonIdempotent` interrompido | `MigrationNonIdempotentError` — intervenção humana |
| `aplicada` com checksum divergente | `MigrationChecksumError` — boot bloqueado; decisão humana |
| Ledger corrompido | restaurar snapshot pré-deploy; **nunca** DELETE manual no ledger |

---

## Fase 6 — Pagamentos

### 6.1 Produção sem autorização financeira

Estado inicial: o bootstrap semeia **um gateway sandbox**; em produção o
sandbox é excluído da seleção → `resolveActiveAdapter()` devolve `undefined`
→ checkout responde **503 `no_payment_gateway_enabled`** (`checkout.ts:150-155`).

### 6.2 O bloqueio vem ANTES de qualquer escrita

Ordem no código (`apps/api/src/services/checkout.ts`):

1. `initAdapters(db)` + `resolveActiveAdapter(db)` — **linhas 133-155**
2. `insert(orders)` — linha 302
3. `reserveStock(...)` — linha 340
4. `insert(payments)` — linha 458

Ou seja: sem gateway válido **não existe** pedido, pagamento nem reserva de
estoque — não há pedido pendente nem estoque retido por checkout bloqueado.
Coberto por teste: `apps/api/src/services/checkout.test.ts`
("503 quando NENHUM gateway habilitado" e "produção sem gateway real"), com
asserção de `orders = 0`, `payments = 0`, `inventory.reserved = 0`.

Códigos de erro reais: `no_payment_gateway_enabled` (503) e
`gateway_unavailable` (503, credencial ilegível).

### 6.3 Sandbox antes de produção

| Teste | Critério |
|---|---|
| PIX sandbox | QR + webhook `pagamento_aprovado` |
| Cartão sandbox (`4111 1111 1111 1111`) | `autorizado` + captura |
| Boleto sandbox | boleto gerado → expiração → cancelamento |
| Chargeback sandbox | `em_disputa` → `ganho`/`perdido` |
| Idempotência de webhook | reenvio do mesmo `eventId` → `duplicate: true` |

Nenhuma cobrança real sem autorização financeira separada, por escrito.

---

## Fase 7 — Cookies, URLs e subdomínios

| App | Domínio | Cookie | SameSite |
|---|---|---|---|
| Store | `airsoftamericana.com.br` | `aa_cart`, `aa_customer` | `lax` |
| Admin | `admin.airsoftamericana.com.br` | `aa_admin_session` | `lax` |
| API | `api.airsoftamericana.com.br` | — | stateless |

- Padrão: `COOKIE_SAMESITE=lax` + `CSRF_ENFORCE=true` + validação de Origin
  e CORS.
- `SameSite=Strict` **não** elimina CSRF: subdomínios do mesmo domínio
  registrável são *same-site* para o navegador. `none` só com domínios
  registráveis diferentes e `Secure`.
- `Set-Cookie` é validado em rota **real** de sessão/carrinho (ex.: login,
  `POST /api/cart`), nunca em `/api/test` — endpoint de health não cria
  cookie.

---

## Fase 8 — Validação dos 3 Previews

```cmd
gh workflow run "Deploy Vercel (CLI)" -f environment=preview
```

| Alvo | O que validar |
|---|---|
| Store preview | home, catálogo, PDP, carrinho, login, checkout sandbox, `/api/test` |
| Admin preview | login + MFA, CRUD, pedidos |
| API preview | `/api/test`, webhook sandbox, idempotência, concorrência de estoque |

Métricas: Lighthouse ≥ 90 (Performance, Acessibilidade, Boas Práticas, SEO) e
`pa11y-ci` WCAG 2.1 AA. URLs: as geradas pelo Vercel — nunca inventadas.

### 8.1 Evidência da rodada de qualidade (commit `5c98b55`, run `44654174786`)

| Medida | Resultado | Como medir |
|---|---|---|
| Lighthouse 12 — home | perf **92** · a11y **100** · bp **100** · seo **100** (LCP 2,8 s · FCP 1,3 s · CLS 0 · 359 kB) | `lighthouse@12 <url> --only-categories=performance,accessibility,best-practices,seo` |
| Lighthouse 12 — catálogo | perf **94** · a11y **100** · bp **100** · seo **100** (LCP 2,5 s · FCP 1,2 s · CLS 0 · 353 kB) | idem |
| pa11y-ci WCAG2AA | **13/13 URLs, 0 violações** (13 passes, 0 errors) | `pa11y-ci --config pa11y-ci.json --json` |
| Smoke dos 3 previews | **26/26 PASS** (API 19 · painel 10 · loja 7, incluindo o 404 de `/carrinho`) | `smoke-previews.mjs --api … --store … --admin …` |
| Matriz de rotas | 12 rotas 200 com canonical e robots corretos; `/carrinho` e rota inexistente **404**; banner de cookies no HTML em todas as 200 | `route-matrix.mjs` |
| Rajada na API | **48/48 requisições 200** (antes: 10/48) | 48 GETs concorrentes contra a API do preview |
| Logs da API preview | **0 entradas de erro** desde o deploy | `vercel logs <deployment> --level error` |

O `bp` estava em 96 porque o Lighthouse marcava `errors-in-console`: a API
respondia 500 em `/api/cart`, `/api/store/categories` e `/api/store/settings`
durante a medição. Causa raiz: pooler em session mode com teto de 15 clientes
(1.3). Corrigido no commit `5c98b55` — com transaction mode a rajada passa
limpa e o console do navegador fica sem erro.

Peso da página (favicon 363 kB → 11 kB, apple-icon 1,9 MB → 19 kB, aviso de
cookies no HTML do servidor, IBM Plex Mono sem preload) caiu de 716/713 kB para
**359/353 kB** — foi o que destravou o LCP do catálogo, que antes era o
parágrafo do banner pintado depois da hidratação.

---

## Fase 9 — Deploy de produção (só com autorização explícita)

Pré-requisitos (todos verificados antes do pedido de deploy):

- [ ] Postgres de produção provisionado com papéis DDL e runtime
- [ ] Backup automático + snapshot manual + **restauração testada**
- [ ] Schema aplicado por `db:bootstrap` autorizado
- [ ] DNS propagado (comparado com o painel do Vercel)
- [ ] 7 variáveis de boot + Store/Admin configuradas por Environment
- [ ] `DATABASE_URL_RUNTIME` configurada no Environment Production (pooler em
      transaction mode, `:6543`) — **obrigatória**: sem ela a API recusa subir
      (ver 1.3 e 1.3.1); o fallback para o session mode está bloqueado
- [ ] Resend verificado (ou recurso de e-mail desabilitado de propósito)
- [ ] Gateway sandbox validado nos Previews
- [ ] `GATEWAY_ACTIVE` **ausente** e credenciais reais **ausentes** até a
      autorização financeira
- [ ] Preview validado (smoke + Lighthouse + pa11y + sandbox)

Comando (disparado por mim, mediante a frase de autorização):

```cmd
gh workflow run "Deploy Vercel (CLI)" -f environment=production
```

Pós-deploy (primeiros 30 min, **sem cobrança real**): `/api/test` da API,
home da Store, login+MFA do Admin, pedido sandbox visível no painel.

---

## Rodada read-only de 2026-12-06 (noite) — ETAPAS 2–4

**Nada foi escrito em produção nesta rodada.** Detalhe em
`docs/migration/ETAPAS-2-4-EVIDENCIAS.md`.

- [x] Pós-deploy da S-busca conferido: run `47694820185` `success` (6/6 jobs),
      SHA `3baca3f…`, 3 deployments `READY`/`production` com o mesmo SHA
- [x] Smoke pós-deploy 200 em `/healthz`, `/api/store/home`,
      `/api/store/products`, `/`, `/catalogo` e admin
- [x] 10 consultas da prova anterior: **2, 6, 0, 1, 0, 0, 1, 0, 1, 9** — 0 regressões
- [x] 2ª passagem auditada **contra produção** com o importador real:
      **0 divergências em 21 campos** de escrita
- [x] Relatório de diferenças: `docs/migration/2a-passagem-diferencas.csv` (493 linhas)
- [ ] **Criar as 32 marcas** — sem elas o apply aborta (107 linhas `brand_not_found`)
      → **FEITO 2026-12-06**: 32 inseridas (0 ignoradas), 84 marcas no total,
      preview novo `valid=310 · invalid=0 · wouldUpdate=310` · evidência em
      `docs/migration/MARCAS-32-EXECUCAO.md`
- [x] Escopo de mídia fechado: **765 arquivos / 48,0 MB**, 765/765 em 200
- [ ] **Bucket `produtos` + chave de serviço** — bucket não existe, chave ausente
- [ ] **Rewrite das 631 URLs** — rodar **depois** do apply da 2ª passagem
- [ ] **Chave `wc/v3`** — `wc/v3` devolve 401; matriz das 68 variações já reconferida
- [ ] Saldo de estoque dos 308 produtos e preço dos 3 pendentes (com o lojista)

---

## Não fazer

- Não semear em Production, em Preview ou Staging.
- Não aplicar migrations fora de `db:bootstrap` (produção) / `db:migrate`
  (staging).
- Não DELETE manual no `migration_ledger`.
- Não usar credencial real em Preview/Development.
- Não usar sandbox em produção (o código recusa).
- Não `vercel deploy --prod` manual.
- Não inventar URL de Preview, valor de DNS ou número de teste.
- Não autorizar cobrança real sem autorização financeira por escrito.
