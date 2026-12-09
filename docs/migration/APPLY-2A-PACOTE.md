# APPLY DA 2ª PASSAGEM — PACOTE DO GATE

**Status:** pronto tecnicamente. **Nenhuma escrita foi feita no catálogo.**
Aguardando autorização explícita do titular para o apply (seção 10).

| | |
|---|---|
| Data do pacote | 2026-12-09 |
| Artefato | `docs/migration/catalogo-import-2a-passagem.csv` (310 linhas) |
| Escopo | 310 produtos · 566 variantes · 631 imagens · 165 categorias · 84 marcas |
| Backup | `apply2a-20261209-145106` — validado por restore test real |
| Rollback | `docs/migration/rollback-2a-passagem.sql` — testado byte a byte (661.772 B) |
| Script do apply | `scripts/apply-2a-gated.mts` (dry-run validado) |

Evidências brutas: `APPLY-2A-PREFLIGHT.json`, `APPLY-2A-ROLLBACK-EVIDENCIA.json`,
`APPLY-2A-EXECUCAO.json` (dry-run) e
`C:\Users\Henryxin7\AppData\Local\Temp\opencode\aaenv\backups\apply2a-20261209-145106\manifesto-backup.json`.

Scripts reproduzíveis (no repo, fora do pacote de produção):

| Script | O que faz |
|---|---|
| `scripts/backup-2a-restore-test.mjs` | restaura o dump num cluster PG17 local e compara md5 com a produção — é o que valida o backup |
| `scripts/gen-rollback-2a.mts` | gera o `rollback-2a-passagem.sql` a partir do snapshot e **testa** o rollback (4/4 + guarda) |
| `scripts/apply-2a-gated.mts` | o gate do apply: dry-run por padrão, apply só com token |

Os dois primeiros só tocam o cluster local (porta 54329). Nenhum deles escreve
em produção.

---

## 1. Identificação do banco e do ambiente

| Item | Valor |
|---|---|
| Projeto Supabase | `psswdwsvybsqrflhpuqx` |
| Host do dump/apply | `db.psswdwsvybsqrflhpuqx.supabase.co:5432` (IPv6) — fallback `aws-1-ca-central-1.pooler.supabase.com:5432` (IPv4, session mode) |
| Database | `postgres` |
| Usuário | `airsoft_ddl` (ACL dedicada; nunca exposta) |
| Servidor | PostgreSQL **17.11** · ferramentas de dump/restore **17.12** |
| Snapshot | `2026-12-09T17:51:09Z` · apply autorizado só depois desse ponto |
| Ambiente | **produção** (não staging, não local) |

O apply **não** passa pelo endpoint HTTP do painel: o proxy `/api/*` do admin
responde **502** (seção 8). O apply roda pelo importador real
(`apps/api/src/services/catalog-import.ts`) contra o banco, dentro do script
gated — mesma função `confirmAndApply` que o endpoint chama.

## 2. Artefato e write-set pinado

| Item | Valor |
|---|---|
| Arquivo | `docs/migration/catalogo-import-2a-passagem.csv` |
| Bytes | 462.277 |
| `csvChecksum` (o que o importador confere) | `57dc8d2adf676d3aa48de8776be2abb002ba04086269d55927348386aa4787d4` |
| `sha256` do arquivo | idem ao `csvChecksum` (o importador usa sha256 do conteúdo) |
| Importador | `apps/api/src/services/catalog-import.ts` · sha256 `09f3e1a228b3ba8bc14653ff6b4c9e27a071ec14711a19680b050fd30da7cbb6` |

O hash do importador é **pinado** no script: se outra pessoa mexer no arquivo
antes do apply, o gate aborta e exige `--aceitar-importador <sha256>` — o hash
aceito fica registrado em `APPLY-2A-EXECUCAO.json`. O write-set auditado é o do
arquivo pinado, não o de uma versão qualquer.

## 3. Backup validado (não é simples exportação)

| Item | Valor |
|---|---|
| `backup_id` | `apply2a-20261209-145106` |
| Artefato | `catalogo-4tablas.dump` — 228.531 B, sha256 `04a4c4fa9c4ab600f617a043d66b068cc71efa10341b0dd9d0a47de6d5f729e2` |
| Comando | `pg_dump -Fc -Z 6 --serializable-deferrable` (snapshot único, consistente) |
| Tabelas no dump | `products`, `product_variants`, `inventory`, `product_images` **+ `brands` + `categories`** (FK de `products`) |
| Contagens | 310 · 566 · 566 · 631 · brands 84 · categories 165 |

Checksums de conteúdo do snapshot (md5 das linhas ordenadas pela PK):

| Tabela | Linhas | md5 |
|---|---|---|
| `products` | 310 | `815923ebe351dc78fd796e236cfd0d00` |
| `product_variants` | 566 | `149ea41c5ed865a09bc59d7d208c97b1` |
| `inventory` | 566 | `84b19c5d04201d82fb3cc3e0387b0f53` |
| `product_images` | 631 | `9aedb53f1556773107e73c9e2ff7c3c0` |

**Restore test real** (não bastava exportar):

1. `initdb` de um cluster PostgreSQL 17.12 local descartável (porta 54329);
2. `pg_restore --exit-on-error` do dump → **sem erro**;
3. comparação contagem + md5 de conteúdo entre produção e restaurado, com
   `DateStyle`/`TimeZone` fixos → **4/4 tabelas idênticas**;
4. órfãos de FK no restaurado → `inv_orfao=0`, `var_orfao=0`, `img_orfao=0`,
   `prod_sem_cat=0`, `prod_sem_marca=0`;
5. cluster derrubado (porta fechada).

Veredito registrado no manifesto: **`RESTAURAVEL E IDENTICO`**.

## 4. Verificação de concorrência — ausência de alterações concorrentes

| Checagem | Resultado |
|---|---|
| Sessões não-ociosas no banco | **0** (nenhuma importação em andamento) |
| `pg_locks` advisory | **0** |
| Transações abertas de terceiros | **0** |
| `audit_logs` desde 2026-12-06 | 20 eventos, **0** de catálogo/importação (só login/MFA/banners/gateway) |
| `products.updated_at` máximo | `2026-12-01T00:10:24Z` — **nada escrito depois do preview** |
| `products.published_at` máximo | `2026-12-01T00:10:24Z` |
| `inventory.updated_at` máximo | `2026-12-01T00:04:03Z` |
| Fingerprint md5 das 4 tabelas × snapshot | **4/4 idênticas** (`products` `815923eb…`, `product_variants` `149ea41c…`, `inventory` `84b19c5d…`, `product_images` `9aedb53f…`) |
| Diff categoria/marca × preview de 2026-12-06 | 461 linhas = 461 linhas, **0 novas, 0 desaparecidas** (309 categoria + 152 marca) |

Duas conclusões independentes de que preço, estoque, promoção, imagem e
variação **não mudaram** desde a validação:

- o md5 de conteúdo das quatro tabelas é o mesmo do snapshot;
- o diff de categoria/marca é byte a byte o mesmo arquivo do preview.

O gate aborta sozinho se qualquer um desses dois mudar no instante do apply.

## 5. Pré-flight final (importador real contra produção)

```
preview: totalLines=311 valid=310 invalid=0 wouldCreate=0 wouldUpdate=310 rejected=0
errors=0  warnings=0
```

### 5.1 As 21 invariantes do write-set

| Campo | Divergências | Campo | Divergências |
|---|---|---|---|
| preço (`variant.price_cents`) | **0** | publicação (`published`) | **0** |
| promoção (`variant.promo_price_cents`) | **0** | destaque (`featured`) | **0** |
| estoque (`inventory.physical`) | **0** | 18+ (`age_restricted`) | **0** |
| imagens (`product_images.url`) | **0** | slug | **0** |
| variações (inserções) | **0** | condição | **0** |
| descrição | 77 * | estado de conservação | **0** |
| descrição técnica | 169 * | itens inclusos | **0** |
| tags | 8 * | garantia (dias) | **0** |
| nome | 27 * | `variant.name` | 21 * |
| `product_images.kind` | **0** | `product_images.alt` | 51 * |
| `product_images.position` | **0** | | |

\* As 353 divergências marcadas são **normalização de texto**, não mudança de
conteúdo — item 5.2. Todas as outras estão em zero.

### 5.2 Comparação com a mudança que entrou no importador (`cleanText`)

Outro trabalho em andamento no repositório adicionou `cleanText`
(`apps/api/src/db/text.ts`) ao importador: na entrada, ele decodifica entidades
HTML (`&#8211;` → `–`, `&` → `&`, `&#215;` → `×`) e colapsa espaços.

O que isso muda **neste** apply:

| | Sem `cleanText` (importador publicado em `3baca3f`) | Com `cleanText` (importador atual, pinado) |
|---|---|---|
| Categorias reatribuídas | 309 | 309 |
| Marcas atribuídas | 152 | 152 |
| Texto | permanece escapado (`&#8211;` na vitrine) | **353 campos normalizados em 207 produtos** |
| Preço / estoque / promoção / imagens / variações | idem | idem |

Os 353 campos normalizados são `nome` 27 · `descrição` 77 · `descrição técnica`
169 · `tags` 8 · `variant.name` 21 · `alt` das imagens 51 — **sempre o mesmo
conteúdo**, só decodificado. A prova é mecânica: para cada um desses campos,
`cleanText(valor_atual) === valor_que_o_apply_grava`. **Divergências reais de
conteúdo: 0.** O texto que a vitrine passa a mostrar é o texto correto, e o
`alt` das imagens volta a bater com o nome do produto.

### 5.3 Estoque — consulta nova, sem presumir zero

```
inventory: 566 linhas · soma physical = 0 · linhas com saldo = 0 · maior saldo = 0
            soma reserved = 0 · linhas reservadas = 0 · linhas com min_quantity != 0 = 0
CSV (310 linhas): soma = 0 · valores distintos = {0}
divergências physical × CSV = 0
```

Nenhum saldo a sobrescrever, nenhuma reserva viva, nenhum `min_quantity`
diferente de zero. `reserved` e `min_quantity` são preservados pelo apply.

### 5.4 Marcas, categorias e variações

| Item | Resultado |
|---|---|
| Marcas | 84 no total · **0 ausentes** (as 32 criadas em 2026-12-06 existem) · 0 duplicadas |
| Categorias | 165 · todos os slugs de destino existem |
| Matriz de variações | 65 produtos · 321 variações no CSV · **0 seriam inseridas** (as 566 de produção cobrem todas) |

## 6. Quantidade exata de registros afetados

| Registro | Quantidade |
|---|---|
| `products` atualizados | **310** |
| — por caminho SKU (preço, promoção, nome da variante, estoque) | 245 |
| — por caminho slug (sem variante com o SKU pai) | 65 |
| `product_variants` com preço/promoção/nome gravados | **245** |
| `inventory` reescritos (`physical`, `min_quantity`, `updated_at`) | **245** |
| `inventory_movements` criados | **0** (o saldo não muda) |
| `product_images` apagadas e reinseridas | **631** |
| `product_variants` inseridas | **0** |
| `brands` / `categories` inseridas | **0** |
| Campos de texto normalizados | **353** (em 207 produtos) |
| `products.updated_at` / `published_at` reescritos | 310 / 310 |

O apply é **transacional** (`confirmAndApply` abre uma transação): ou entra
tudo, ou nada.

## 7. Estratégia de rollback

### 7.1 Primária — `docs/migration/rollback-2a-passagem.sql`

Gerado a partir do snapshot (não escrito à mão): o arquivo carrega o estado
exato das 4 tabelas em tabelas temporárias e faz `UPDATE` por id +
`delete/insert` das imagens, **tudo em uma transação**, com uma guarda que
aborta se o catálogo não estiver no formato do snapshot.

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f docs/migration/rollback-2a-passagem.sql
```

**Teste real executado** (cluster PostgreSQL local, nada em produção):

1. restaurou o dump em dois bancos;
2. **simulou o apply** (mesmo write-set do `confirmAndApply`) em um deles;
3. rodou o rollback gerado;
4. comparou contagem + md5 com o snapshot → **4/4 tabelas byte-idênticas**
   (`products` `815923eb…`, `product_variants` `149ea41c…`, `inventory`
   `84b19c5d…`, `product_images` `9aedb53f…`); diff coluna a coluna em
   `inventory`: **0 diferenças**;
5. testou a guarda num terceiro banco com o catálogo adulterado (1 imagem
   removida): o script **abortou** (`exit 3`, `GUARDA: imagens=630
   (snapshot=631)`) e **não escreveu nada**.

O arquivo imprime no final os 4 md5 pós-rollback, para comparar com a seção 3.

O arquivo é **gerado**, não editado à mão: `scripts/gen-rollback-2a.mts` o
produz a partir do dump e roda o teste acima (4/4 + guarda) num cluster local
antes de gravar. O(sql) atual: 661.772 B, sha256
`4c90ba9298e00fdadf9a6e309d4542437893a87a52e299d8b75b041e58427783`
(muda a cada geração só porque o cabeçalho carrega o timestamp). A evidência
do teste está em `APPLY-2A-ROLLBACK-EVIDENCIA.json`.

### 7.2 Secundária — repor o dump

`pg_restore --data-only` do `catalogo-4tablas.dump` para as 4 tabelas, numa
transação, na ordem `product_images` → `inventory` → `product_variants` →
`products` (FK).

### 7.3 Terceira — reimportar

Reaplicar `docs/migration/catalogo-import.csv` (1ª passagem, idempotente)
reverte categoria/marca/preço/estoque/imagens ao estado anterior.

### 7.4 Exclusão deliberada

`inventory.reserved` **não** é restaurado: o apply nunca escreve esse campo e
uma reserva viva (venda posterior ao apply) não pode ser cancelada por um
rollback. O `UPDATE` de `inventory` só toca linhas com `reserved = 0`.

## 8. Painel admin — "Falha na credencial" (diagnóstico, sem correção)

**Causa raiz:** a variável `NEXT_PUBLIC_API_URL` do projeto admin
(`prj_qdcrPg8o4hA4UbIVVCO7rnOgcYOu`, Preview e Production) aponta para
`https://api.airsoftamericana.com.br`, que está **NXDOMAIN**. O rewrite
`/api/*` do `next.config.ts` usa esse valor como destino → toda chamada do
painel devolve **502**, e o formulário de login traduz isso para "Falha na
credencial".

| Checagem | Resultado |
|---|---|
| `GET /api/store/brands` pelo painel | **502** |
| `POST /api/auth/admin-login` pelo painel | **502** |
| `GET /api/store/brands` na API direta | **200** |
| `POST /api/auth/admin-login` na API direta (senha errada) | **401** `E-mail ou senha incorretos` |
| Conta `admin@airsoftamericana.com.br` | `active=true`, `role=admin`, argon2id (97 chars), `mfa_enabled=true`, TOTP configurado, último login 2026-11-13 |
| CSRF | não bloqueia o login (`csrfGuard` só protege `/api/admin`) |
| DNS `api.airsoftamericana.com.br` / `admin.airsoftamericana.com.br` | NXDOMAIN |
| Loja | não sofre: env = `https://airsoftamericana-api.vercel.app`, proxy `/api/*` responde 200 |

**Dois caminhos de correção** (ambos exigem autorização):

1. **A — env var + redeploy:** `NEXT_PUBLIC_API_URL` do projeto admin →
   `https://airsoftamericana-api.vercel.app` e novo deploy do admin.
2. **B — DNS:** criar `A api` (e `A admin`) apontando para a Vercel no
   Hostgator; o painel volta a funcionar sem novo deploy.

Caminho B é o mais barato e resolve API e painel de uma vez. Nenhuma das duas
foi executada.

## 9. Plano pós-execução (roda depois do apply autorizado)

1. **Apply uma única vez** — o script já registra `created`, `updated`,
   `rejected` e `errors` em `docs/migration/APPLY-2A-EXECUCAO.json`.
   Esperado: `created=0 · updated=310 · rejected=0 · errors=0`.
2. **Conferir os totais** (o script faz isso e compara com o alvo):
   310 produtos · 566 variantes · 631 imagens · 67 promoções · 310 publicados ·
   154 com 18+ · estoque físico 0 · reservado 0 · 165 categorias · 84 marcas.
3. **Conferir valor a valor** contra o CSV (categoria, marca, nome, textos,
   flags, preço, promoção, estoque e o conjunto de imagens de cada produto).
4. **Smoke** da API e da vitrine: `/healthz`, `/api/store/home`,
   `/api/store/products` (`total=310`), `/`, `/catalogo`.
5. **Comparar com o snapshot**: os md5 de `products` e `product_images` mudam
   (é o apply); contagens e estrutura continuam 310/566/631.
6. **Se algo estiver errado**: rodar o rollback da seção 7.1 e revalidar os
   md5 contra a seção 3.

Ordem que **não** muda: o rewrite das 631 URLs só pode rodar **depois** do
apply — o apply apaga e reinsere `product_images` com as URLs do CSV (ainda do
legado).

## 10. Como autorizar

O gate está no script; o comando exato (a partir da raiz do repositório):

```bash
npx tsx scripts/apply-2a-gated.mts \
  --env "<arquivo local com DATABASE_URL>" \
  --apply --autorizar=APPLY-2A-PRODUCAO
```

O script refaz **todas** as verificações (artefato, importador pinado, backup,
concorrência, fingerprint × snapshot, preview, invariantes, estoque, diff) e
aborta sem escrever na primeira falha. Se o importador tiver mudado desde
este pacote, ele exige `--aceitar-importador <sha256>` e registra o hash
aceito.

Dry-run (não escreve nada):

```bash
npx tsx scripts/apply-2a-gated.mts --env "<arquivo local com DATABASE_URL>"
```

## 11. Pendências que continuam fora deste gate

| Pendência | Quem resolve |
|---|---|
| Saldo real dos 308 produtos (hoje `physical = 0` no catálogo inteiro) | lojista |
| Preço de `LEG-15766`, `LEG-9622`, `LEG-11017` | lojista |
| 68 variações do legado com preço/estoque (precisa de `wc/v3` read-only) | lojista |
| Bucket `produtos` no Supabase + chave de serviço | lojista |
| Upload dos 765 arquivos e rewrite das 631 URLs (depois do apply) | bloqueado até o apply |
| DNS `A api` / `A admin` ou env var do admin (painel 502) | lojista / autorização |
| Publicação: só por `workflow_dispatch` com `environment=production` (Environment `production` id `27304571674`, required reviewer `RyanHenry29`, branch `master`), sem autoaprovar o portão | autorização do titular |
