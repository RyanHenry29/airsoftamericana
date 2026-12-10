# APPLY DA 2ª PASSAGEM — PACOTE DO GATE

**Status:** pronto tecnicamente. **Nenhuma escrita foi feita no catálogo.**
Aguardando autorização explícita do titular para o apply (seção 10).

| | |
|---|---|
| Data do pacote | 2026-12-10 (revisão 3, após a recorrência de concorrência — seções 4.1 e 4.2) |
| Artefato | `docs/migration/catalogo-import-2a-passagem.csv` (310 linhas) |
| Escopo | 310 produtos · 566 variantes · 631 imagens · 165 categorias · 84 marcas |
| Backup | `apply2a-20261210-001515` — validado por restore test real (4/4 + 46/46 colunas) · pin em `APPLY-2A-BACKUP-PIN.json` |
| Rollback | `docs/migration/rollback-2a-passagem.sql` — testado byte a byte (661.776 B) |
| Script do apply | `scripts/apply-2a-gated.mts` (dry-run validado) |
| Ciclo completo | `scripts/prepare-2a-apply.mts` — backup → rollback → pin → dry-run → comando de autorização |

Evidências brutas: `APPLY-2A-PREFLIGHT.json`, `APPLY-2A-ROLLBACK-EVIDENCIA.json`,
`APPLY-2A-EXECUCAO.json` (dry-run), `APPLY-2A-BACKUP-PIN.json` (pin do backup
vigente) e
`C:\Users\Henryxin7\AppData\Local\Temp\opencode\aaenv\backups\apply2a-20261210-001515\manifesto-backup.json`
(+ `snapshot-linhas.json` na mesma pasta).

Scripts reproduzíveis (no repo, fora do pacote de produção):

| Script | O que faz |
|---|---|
| `scripts/backup-2a.mjs` | backup novo: `pg_dump` consistente + restore test real + manifesto |
| `scripts/backup-2a-restore-test.mjs` | reexecuta o restore test de um dump já existente |
| `scripts/gen-rollback-2a.mts` | gera o `rollback-2a-passagem.sql` a partir do snapshot e **testa** o rollback (4/4 + guarda) |
| `scripts/apply-2a-gated.mts` | o gate do apply: dry-run por padrão, apply só com token |
| `scripts/prepare-2a-apply.mts` | **ciclo completo**: backup → rollback testado → pin → dry-run → comando de autorização |

Os três primeiros só tocam o cluster local (porta 54329). Nenhum deles escreve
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
| Snapshot | `2026-12-10T03:15:17.232Z` · apply autorizado só depois desse ponto |
| Ambiente | **produção** (não staging, não local) |

O apply **não** passa pelo endpoint HTTP do painel. O proxy `/api/*` do admin
voltou a responder (seção 8 — corrigido em 2026-12-09 23:33Z), mas o apply roda
pelo importador real (`apps/api/src/services/catalog-import.ts`) contra o banco,
dentro do script gated — mesma função `confirmAndApply` que o endpoint chama,
com a vantagem de refazer **todas** as verificações antes de gravar e registrar
a evidência.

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
| `backup_id` | `apply2a-20261210-001515` (fonte de verdade: `APPLY-2A-BACKUP-PIN.json`) |
| Artefato | `catalogo-4tablas.dump` — 228.575 B, sha256 `862815e070045de299f5b2a2b819ac4cfc93e29a65739075ceac0b19b805cb61` |
| Comando | `pg_dump -Fc -Z 6 --serializable-deferrable` (snapshot único, consistente) |
| Tabelas no dump | `products`, `product_variants`, `inventory`, `product_images` **+ `brands` + `categories`** (FK de `products`) |
| Contagens | 310 · 566 · 566 · 631 · brands 84 · categories 165 |
| Snapshot | `2026-12-10T03:15:17.232Z` |
| Extras | `snapshot-linhas.json` (1.130.220 B) — linha a linha, no texto exato do servidor |

> **O pin é a fonte de verdade.** `docs/migration/APPLY-2A-BACKUP-PIN.json` guarda
> o `backup_id` + sha256 do dump vigente; o gate confere **dump == pin ==
> manifesto**. Trocar de backup não é mais edição manual de constante: é
> `npx tsx scripts/prepare-2a-apply.mts --env <arquivo.env>`, que refaz
> backup → rollback testado → pin → dry-run e imprime o comando de autorização.
> O gate também passa a **rejeitar backup com mais de 120 min** (`MAX_IDADE_BACKUP_MIN`) —
> a idade do backup é a medida direta da janela de risco.

Checksums de conteúdo do snapshot (md5 das linhas ordenadas pela PK):

| Tabela | Linhas | md5 |
|---|---|---|
| `products` | 310 | `815923ebe351dc78fd796e236cfd0d00` |
| `product_variants` | 566 | `149ea41c5ed865a09bc59d7d208c97b1` |
| `inventory` | 566 | `0b06a6728d19a0259205cdcba6a65e2d` |
| `product_images` | 631 | `9aedb53f1556773107e73c9e2ff7c3c0` |

> O md5 de `inventory` mudou em relação ao snapshot anterior
> (`bf4e5f89…` → `0b06a672…`) por causa do incidente da seção 4.2 — a linha de
> `LEG-10939` foi tocada e revertida por um teste E2E de outra frente, e o
> `updated_at` ficou com o valor novo. O conteúdo de estoque é o mesmo
> (566 linhas, soma 0, reservado 0, min 0).
>
> O manifesto também guarda **checksum por coluna** (26 + 8 + 6 + 6 colunas) —
> é o que permite ao gate dizer *qual* coluna divergiu, e não só que a tabela
> inteira divergiu.

**Restore test real** (não bastava exportar):

1. `initdb` de um cluster PostgreSQL 17.12 local descartável (porta 54329);
2. `pg_restore --exit-on-error` do dump → **sem erro**;
3. comparação contagem + md5 de conteúdo entre produção e restaurado, com
   `DateStyle`/`TimeZone` fixos → **4/4 tabelas idênticas**;
4. órfãos de FK no restaurado → `inv_orfao=0`, `var_orfao=0`, `img_orfao=0`,
   `prod_sem_cat=0`, `prod_sem_marca=0`;
5. **checksums por coluna** (26 + 8 + 6 + 6 colunas) → **TODAS IDÊNTICAS**;
6. cluster derrubado (porta fechada).

Veredito registrado no manifesto: **`RESTAURAVEL E IDENTICO`**.

## 4. Verificação de concorrência — ausência de alterações concorrentes

| Checagem | Resultado |
|---|---|
| Sessões não-ociosas no banco | **0** (nenhuma importação em andamento) |
| `pg_locks` advisory | **0** |
| Transações abertas de terceiros | **0** |
| `audit_logs` desde 2026-12-06 | eventos de **catálogo/importação**: apenas `product.created` / `product.image.added` / `product.unpublished` do **produto de teste** de outra frente (00:53:52Z, já removido); **0** importações de CSV |
| `products.updated_at` máximo | `2026-12-01T00:10:24Z` — **nada escrito depois do preview** |
| `products.published_at` máximo | `2026-12-01T00:10:24Z` |
| `inventory.updated_at` máximo | `2026-12-09T23:43:58Z` — a linha do teste E2E de `LEG-10939` (seção 4.2) |
| Fingerprint md5 das 4 tabelas × snapshot | **4/4 idênticas** (`products` `815923eb…`, `product_variants` `149ea41c…`, `inventory` `0b06a672…`, `product_images` `9aedb53f…`) |
| Checksums por coluna × snapshot | **46/46 idênticas** (26 products + 8 variants + 6 inventory + 6 images) |
| Linhas fora do escopo do CSV | **0** produtos · **0** variantes · **0** inventory · **0** imagens |
| Diff categoria/marca × preview de 2026-12-06 | 461 linhas = 461 linhas, **0 novas, 0 desaparecidas** (309 categoria + 152 marca) |

Duas conclusões independentes de que preço, estoque, promoção, imagem e
variação **não mudaram** desde a validação:

- o md5 de conteúdo das quatro tabelas é o mesmo do snapshot;
- o diff de categoria/marca é byte a byte o mesmo arquivo do preview.

O gate aborta sozinho se qualquer um desses dois mudar no instante do apply.

### 4.1 Incidente de concorrência — o gate bloqueou uma escrita real

Na rodada das 22:38Z o gate **abortou sozinho**, com três falhas:

```
[FALHA] sem-drift-vs-backup: products=identico · product_variants=identico · inventory=DIVERGENTE · product_images=identico
[FALHA] invariantes-fora-de-texto: [["estoque",1]]
[FALHA] estoque-sem-alteracao: divergencias=1 · reservas vivas=0 · min!=0=0
```

Diagnóstico (read-only, `inventory_movements` + `audit_logs`):

| Hora (UTC) | Evento | Quem |
|---|---|---|
| 22:20:49Z | `LEG-21057` · `stock.movement` **entrada** · physical 0→2 · "teste de auditoria — checkout (será revertido)" | sessão do painel (usuário admin `abd17a3e…`) |
| 22:38:43Z | `LEG-21057` · `stock.movement` **saída** · physical 2→0 · "fim do teste de auditoria — revertendo estoque de teste" | mesma sessão |

O valor de estoque **voltou ao original**, mas o `updated_at` da linha ficou
com o timestamp novo — por isso o md5 de `inventory` deixou de bater com o
snapshot. Isso é exatamente o comportamento exigido: o gate aborta quando
qualquer coluna do write-set muda, mesmo que o valor final volte ao mesmo.

### 4.2 Recorrência — 23:43Z e 01:39Z: o gate ficou cego, não burro

O mesmo padrão voltou **duas vezes** (23:43:58Z e 00:53:52Z), e na segunda
vez trouxe algo mais grave: um **produto inteiro criado em produção** por
outra frente de auditoria.

| Hora (UTC) | Evento | Efeito |
|---|---|---|
| 23:43:58Z | `LEG-10939` · entrada 0→1 + saída 1→0 ("TESTE AUDITORIA" / "ESTORNO TESTE AUDITORIA") | `inventory.updated_at` novo → md5 divergente |
| 23:43:58Z | `LEG-10939` · entrada 0→2 + saída 2→0 ("TESTE E2E CHECKOUT (AUDITORIA)") | idem, segundo par |
| 00:53:52Z | `product.created` + `product.image.added` + `product.unpublished` — **"PRODUTO TESTE AUDITORIA 847742"** | catálogo 310 → **311** produtos, 566 → 567 variantes, 566 → 567 inventory, 631 → 632 imagens |

O gate abortou nos dois casos — certo. Mas o diagnóstico era ruim: dizia
"inventory=DIVERGENTE" sem dizer **qual coluna** e **qual linha**. Isso
obrigava a refazer o diagnóstico à mão em cada incidente.

**Correções aplicadas ao gate** (todas no setor deste pacote, sem tocar
código de outra frente):

1. **Backup guarda checksum por coluna** (`checksums_por_coluna` no manifesto)
   e o **snapshot linha a linha** (`snapshot-linhas.json`, ~1,1 MB, com os
   valores no texto exato do servidor). O restore test passa a conferir também
   os checksums por coluna.
2. **Quando há drift, o gate aponta a tabela, a coluna e a linha**, com o valor
   antigo → novo, e lista os `inventory_movements` e os eventos de
   `audit_logs` das últimas 8 h — a causa fica na própria saída do gate.
3. **Nova trava `sem-linhas-fora-do-escopo`**: linhas de produção que não
   estão no CSV (produto de teste, por exemplo) **abortam o apply**. Sem
   isso, um produto de teste de outra frente contaminaria as contagens do
   pós-execução.
4. **Escopo do CSV corrigido**: o escopo passa a ser o SKU principal **mais
   todas as SKUs de `variations`** de cada linha (631 SKUs, não 310). A
   primeira versão contava só o SKU principal e acusava 321 variantes "fora
   do escopo" que, na verdade, estavam no CSV.
5. **Totais pós-execução passam a ser do escopo do CSV**, e o catálogo inteiro
   é reportado à parte — assim a contagem não depende de linhas de terceiros.

**Estado atual:** o produto de teste foi removido pela própria frente que o
criou (catálogo voltou a 310/566/631). Backup refeito →
`apply2a-20261210-001515`, restore test 4/4 **e** checksums por coluna
TODAS IDÊNTICAS; rollback regenerado e re-testado (4/4 byte-idênticas,
guarda abortando com exit 3); dry-run **verde**. O ciclo completo foi
automatizado em `scripts/prepare-2a-apply.mts` (backup → rollback → pin →
dry-run → comando), porque refazer isso na mão foi o que custou as três
rodadas da madrugada.

**Risco residual (inalterado e agora instrumentado):** existe outra sessão
operando o painel admin em produção (entradas/saídas de estoque de teste,
produtos de teste, banners, MFA). Se ela tocar estoque de um produto do CSV
entre o apply e a verificação pós-execução, o gate aborta de novo — agora
com o diagnóstico do motivo. Por isso o apply está bloqueado até a
autorização e deve ser feito em janela sem esse tipo de atividade.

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
   `0b06a672…`, `product_images` `9aedb53f…`); diff coluna a coluna em
   `inventory`: **0 diferenças**;
5. testou a guarda num terceiro banco com o catálogo adulterado (1 imagem
   removida): o script **abortou** (`exit 3`, `GUARDA: imagens=630
   (snapshot=631)`) e **não escreveu nada**.

O arquivo imprime no final os 4 md5 pós-rollback, para comparar com a seção 3.

O arquivo é **gerado**, não editado à mão: `scripts/gen-rollback-2a.mts` o
produz a partir do dump e roda o teste acima (4/4 + guarda) num cluster local
antes de gravar. O(sql) atual: 661.776 B (o sha256 muda a cada geração porque
o cabeçalho carrega o timestamp; o identificador estável é o `backup_id` do
cabeçalho: `apply2a-20261210-001515`). A evidência do teste está em
`APPLY-2A-ROLLBACK-EVIDENCIA.json`.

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

## 8. Painel admin — "Falha na credencial" (diagnóstico · **corrigido**)

**Diagnóstico original (20:45Z):** a variável `NEXT_PUBLIC_API_URL` do projeto
admin apontava para `https://api.airsoftamericana.com.br`, que está
**NXDOMAIN**. O rewrite `/api/*` do `next.config.ts` usava esse valor como
destino → toda chamada do painel devolvia **502**, e o formulário de login
traduzia isso para "Falha na credencial".

**Estado atual (23:33Z, reconferido):** o problema **não existe mais**. O
`next.config.ts` do admin passou a ter fallback de production
(`API_PROXY_TARGET` → `NEXT_PUBLIC_API_URL` → `https://airsoftamericana-api.vercel.app`),
o projeto admin foi recriado/migrado na Vercel e o proxy responde o backend
corretamente.

| Checagem (23:33Z) | Resultado |
|---|---|
| `GET /api/store/brands` pelo painel | **200** · 10.866 B (mesmo corpo da API direta) |
| `POST /api/auth/admin-login` pelo painel (senha errada) | **401** `E-mail ou senha incorretos` — o proxy **alcança a API** |
| `GET /api/admin/me` pelo painel | **401** `Não autenticado` (exige sessão, como deve) |
| `GET /api/auth/admin-login` (GET em rota de POST) | **404** — só `POST` existe nesse caminho |
| `GET /` do painel | **200** · 14.558 B |
| `GET /api/store/brands` na API direta | **200** |
| `GET /healthz` na API direta | **200** `ok=true` |
| `GET /api/store/products?limit=1` | **200** `total=310` |
| Loja `/` e `/catalogo` | **200** |
| DNS `api.airsoftamericana.com.br` / `admin.airsoftamericana.com.br` | NXDOMAIN (irrelevante agora: o proxy usa o alias `*.vercel.app`) |
| Conta `admin@airsoftamericana.com.br` | `active=true`, `role=admin`, argon2id, `mfa_enabled=true`, TOTP configurado |

**Consequência para este gate:** o apply **pode** ser feito pelo painel
(`POST /api/admin/catalog/import/preview` → `/import/apply`), porque o proxy
responde. O script `scripts/apply-2a-gated.mts` continua sendo o caminho
preferido, porque ele refaz todas as verificações antes de gravar e registra
a evidência — o endpoint do painel não tem essa trava.

**Ainda pendente (não é do meu setor):** o registro `A api` / `A admin` no
Hostgator continua NXDOMAIN. Isso não bloqueia nada agora (o proxy usa o
alias Vercel), mas o link de redefinição de senha e os e-mails que apontem
para `api.airsoftamericana.com.br` continuam caindo no WordPress legado.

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
| DNS `A api` / `A admin` (Hostgator) — o painel já funciona pelo alias Vercel | lojista |
| Publicação: só por `workflow_dispatch` com `environment=production` (Environment `production` id `27304571674`, required reviewer `RyanHenry29`, branch `master`), sem autoaprovar o portão | autorização do titular |
