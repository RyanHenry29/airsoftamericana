# RELATÓRIO ÚNICO DO SETOR — Migração 2A / catálogo (produção)

> Documento para a IA que **compacta os relatórios dos 6 setores e faz o deploy**.
> Setor: **Migração 2A (produção)**. Fronteira: `docs/migration/**`,
> `scripts/apply-2a-gated.mts`, `scripts/backup-2a.mjs`,
> `scripts/backup-2a-restore-test.mjs`, `scripts/gen-rollback-2a.mts`,
> `docs/CHECKLIST_OPERACIONAL_LANCAMENTO.md`.
>
> **Estado: pronto e bloqueado.** Nada foi escrito no catálogo. O apply espera
> autorização explícita do titular.

## 1. Resumo executivo

A 2ª passagem do catálogo (310 produtos do legado para o modelo novo) está
**pronta para aplicar em produção**, com backup validado por restauração real,
rollback testado byte a byte e gate automatizado que aborta na primeira
divergência. O apply **não** foi executado: falta a autorização do titular.

| Item | Valor |
|---|---|
| Artefato | `docs/migration/catalogo-import-2a-passagem.csv` · 310 linhas · 462.277 B |
| `sha256` do artefato | `57dc8d2adf676d3aa48de8776be2abb002ba04086269d55927348386aa4787d4` |
| Importador pinado | `apps/api/src/services/catalog-import.ts` · sha256 `09f3e1a228b3ba8bc14653ff6b4c9e27a071ec14711a19680b050fd30da7cbb6` |
| Banco | Supabase `psswdwsvybsqrflhpuqx` · db `postgres` · PostgreSQL 17.11 · **produção** |
| Snapshot | `2026-12-10T03:15:17.232Z` |
| Backup | `apply2a-20261210-001515` · dump 228.575 B · sha256 `862815e070045de299f5b2a2b819ac4cfc93e29a65739075ceac0b19b805cb61` |
| Rollback | `docs/migration/rollback-2a-passagem.sql` · 661.776 B · **testado** |
| Pin | `docs/migration/APPLY-2A-BACKUP-PIN.json` — fonte de verdade do backup vigente |
| Ciclo | `scripts/prepare-2a-apply.mts` — backup → rollback → pin → dry-run → comando |
| Preview | `valid 310 · invalid 0 · wouldCreate 0 · wouldUpdate 310 · rejected 0` |
| Divergências fora de texto | **0** (21 invariantes conferidas) |

## 2. Backup validado (o que o deploy precisa saber)

Backup **não** é "exportação que parece boa": o dump foi restaurado num cluster
PostgreSQL local real e comparado **byte a byte** com a origem.

| Tabela | Linhas | md5 (snapshot → restaurado) | Veredito |
|---|---|---|---|
| `products` | 310 | `815923eb…` → idêntico | ✅ |
| `product_variants` | 566 | `149ea41c…` → idêntico | ✅ |
| `inventory` | 566 | `0b06a672…` → idêntico | ✅ |
| `product_images` | 631 | `9aedb53f…` → idêntico | ✅ |

- 0 órfãos de FK no cluster restaurado; cluster derrubado depois do teste.
- **46/46 checksums por coluna idênticos** (26 products + 8 variants + 6 inventory + 6 images).
- Dump inclui `brands` (84) e `categories` (165) para a FK de `products` fechar.
- Manifesto: `…\aaenv\backups\apply2a-20261210-001515\manifesto-backup.json`
  (`veredito_backup_validado: VALIDADO`, `restore_test.veredito: RESTAURAVEL E IDENTICO`).
- Snapshot linha a linha: `…\apply2a-20261210-001515\snapshot-linhas.json` (1.130.220 B) —
  é o que permite ao gate dizer **qual linha e qual coluna** divergiram.
- Pin versionado: `docs/migration/APPLY-2A-BACKUP-PIN.json` — o gate confere
  **dump == pin == manifesto**.

## 3. Rollback testado

`docs/migration/rollback-2a-passagem.sql` — SQL cirúrgico transacional gerado
a partir do snapshot (uma transação, com guarda de formato).

| Teste | Resultado |
|---|---|
| apply simulado → rollback | **4/4 tabelas byte-idênticas** |
| diff coluna a coluna em `inventory` | **0** divergências |
| guarda com catálogo alterado | **abortou (exit 3)**, dados intactos |

Evidência: `docs/migration/APPLY-2A-ROLLBACK-EVIDENCIA.json`.

**Ressalva operacional:** `inventory.reserved` **não** é restaurado pelo rollback
(o apply nunca escreve o campo; reserva viva não pode ser cancelada).

## 4. Incidentes de concorrência (22:38Z, 23:43Z, 00:53Z) — o que a outra IA precisa saber

O gate **abortou sozinho** três vezes. O padrão é sempre o mesmo: outra
frente (auditoria/E2E do painel) mexe em estoque em produção e o `updated_at`
fica novo — aborta porque o catálogo não está no estado validado, **não** por
erro do gate.

| Hora (UTC) | Evento | Efeito |
|---|---|---|
| 22:20:49Z / 22:38:43Z | `LEG-21057` entrada 0→2 + saída 2→0 ("teste de auditoria") | `inventory.updated_at` novo → md5 divergente |
| 23:43:58Z | `LEG-10939` entrada 0→1 + saída 1→0, depois entrada 0→2 + saída 2→0 ("TESTE E2E CHECKOUT (AUDITORIA)") | idem, 2 pares |
| 00:53:52Z | `product.created` + `product.image.added` + `product.unpublished` — **"PRODUTO TESTE AUDITORIA 847742"** | catálogo 310 → **311** produtos (566 → 567 variantes, 566 → 567 inventory, 631 → 632 imagens) |

Em todos os casos o **valor de estoque voltou ao original** — mas o
`updated_at` ficou com o timestamp novo, e por isso o md5 da linha deixou de
bater com o snapshot. O abort é o comportamento exigido: o apply só pode rodar
com o catálogo no estado validado.

Consequências já aplicadas:

1. Backups refeitos (`…-201316` → `…-220540` → `…-223859` → `…-001515`) e
   rollback regenerado e re-testado a cada vez.
2. O gate passou a **abortar se o `inventory` divergir do snapshot**, mesmo que
   o valor final volte ao original.
3. **O gate ficou preciso** (esta rodada): o backup agora guarda checksum **por
   coluna** e o **snapshot linha a linha**; quando há drift, o gate aponta
   tabela + coluna + linha com o valor antigo → novo, e lista os
   `inventory_movements` e os eventos de `audit_logs` das últimas 8 h.
4. **Nova trava `sem-linhas-fora-do-escopo`**: linhas de produção fora do CSV
   (o produto de teste) abortam o apply — sem isso elas contaminariam as
   contagens do pós-execução.
5. **Escopo do CSV corrigido**: SKU principal **+ todas as SKUs de `variations`**
   (631 SKUs, não 310). A primeira versão contava só o SKU principal e acusava
   321 variantes "fora do escopo" que estavam no CSV.
6. **Totais pós-execução passaram a ser do escopo do CSV**, com o catálogo
   inteiro reportado à parte.
7. **O pin do backup saiu da constante e virou arquivo versionado**
   (`APPLY-2A-BACKUP-PIN.json`), e o **ciclo inteiro** (backup → rollback
   testado → pin → dry-run → comando de autorização) virou um comando:
   `scripts/prepare-2a-apply.mts`. Refazer isso à mão foi o que custou as três
   rodadas da madrugada. O gate também **rejeita backup com mais de 120 min**.
8. O apply precisa rodar em **janela sem atividade de painel sobre estoque ou
   catálogo**.

**Estado:** o produto de teste foi removido pela própria frente que o criou
(catálogo voltou a 310/566/631). Backup `…-001515` validado
(4/4 + 46/46 colunas), rollback re-testado (4/4 + guarda), dry-run **verde**.

## 5. Write-set do apply (o que muda e o que não muda)

| Tabela | O que acontece |
|---|---|
| `products` | 310 atualizados — 245 pelo caminho por SKU, 65 por slug |
| `product_variants` | 566 lidas · **0 inseridas** |
| `inventory` | 245 linhas escritas · **0 movimentos de estoque** |
| `product_images` | 631 apagadas e reinseridas |
| `brands` / `categories` | **0 inseridas** (84 e 165 já existem) |

Preservados: `reserved`, `min_quantity`, preço, promoção, 18+, publicação.
`published_at`/`updated_at` são reescritos. `reserved`/`min_quantity` **não são
tocados**. A garantia presente com valor vazio não é escrita.

## 6. Pré-flight final (o que o gate reexecuta antes de gravar)

| Verificação | Resultado |
|---|---|
| Artefato (sha256 do CSV) | ✅ `57dc8d2a…7d4` |
| Importador pinado | ✅ `09f3e1a2…cbb6` |
| Backup validado (dump + restore test + 46/46 checksums por coluna) | ✅ `apply2a-20261210-001515` (pin versionado) |
| Concorrência (preço, estoque, promoção, imagem, variação) | ✅ sem alteração |
| Fingerprint × snapshot | ✅ 4/4 idênticas |
| Checksums por coluna × snapshot | ✅ 46/46 idênticas |
| Linhas fora do escopo do CSV | ✅ 0 produtos · 0 variantes · 0 inventory · 0 imagens |
| Preview (`validateAndPreview` contra produção) | ✅ 310 / 0 / 0 / 310 / 0 |
| 21 invariantes | ✅ 0 divergências fora de texto |
| `inventory.physical` nos 245 produtos do caminho por SKU | ✅ 0 divergências · 0 reservas · 0 `min_quantity ≠ 0` |
| Diff categoria/marca | ✅ 309 + 152 = 461 |
| Normalizações de texto | 353 em 207 produtos — `cleanText(atual) === valor gravado` em **todas**; divergências reais de conteúdo: **0** |

Estado do catálogo em produção no momento: 310 produtos · 566 variantes ·
631 imagens · 165 categorias · 84 marcas · 67 promoções · 310 publicados ·
154 com 18+ · **estoque físico 0** (soma 0 em 566 linhas, reservado 0, min 0).

## 7. Como autorizar (comando exato)

**Antes do apply, rode o ciclo completo** — ele refaz backup, rollback testado,
pin e dry-run, e só então imprime o comando:

```bash
npx tsx scripts/prepare-2a-apply.mts --env "<arquivo local com DATABASE_URL>"
```

Depois, com a autorização do titular:

```bash
npx tsx scripts/apply-2a-gated.mts \
  --env "<arquivo local com DATABASE_URL>" \
  --apply --autorizar=APPLY-2A-PRODUCAO
```

O script refaz **todas** as verificações da §6 antes de gravar e aborta sem
escrever na primeira falha. Se o importador tiver mudado desde este pacote,
exige `--aceitar-importador <sha256>` e registra o hash aceito.

Dry-run (não escreve nada):

```bash
npx tsx scripts/apply-2a-gated.mts --env "<arquivo local com DATABASE_URL>"
```

Saída: `docs/migration/APPLY-2A-EXECUCAO.json`
(`modo: DRY-RUN | APPLY`, com `etapas[]` e `bloqueios[]`).

## 8. Pós-execução (roda depois do apply autorizado)

1. Apply **uma única vez**; registrar `created`/`updated`/`rejected`/`errors`.
   Esperado: `created=0 · updated=310 · rejected=0 · errors=0`.
2. Conferir totais: 310 produtos · 566 variantes · 631 imagens · 67 promoções ·
   310 publicados · 154 com 18+ · estoque físico 0 · reservado 0 ·
   165 categorias · 84 marcas.
3. Conferir valor a valor contra o CSV (categoria, marca, nome, textos, flags,
   preço, promoção, estoque e o conjunto de imagens de cada produto).
4. Smoke API + vitrine: `/healthz`, `/api/store/home`,
   `/api/store/products?limit=1` (`total=310`), `/`, `/catalogo`.
5. Comparar com o snapshot: os md5 de `products` e `product_images` mudam
   (é o apply); contagens e estrutura continuam 310/566/631.
6. Se algo estiver errado: rodar o rollback da §3 e revalidar os md5.

**Ordem que não muda:** rewrite das 631 URLs só **depois** do apply (o apply
apaga e reinsere `product_images` com as URLs do CSV, ainda do legado).
Antes do rewrite: upload dos 765 arquivos (48,0 MB) no bucket `produtos`.

## 9. Estado do painel admin (diagnóstico fechado — não bloqueia o apply)

O "Falha na credencial" do painel era `NEXT_PUBLIC_API_URL` apontando para
`api.airsoftamericana.com.br` (NXDOMAIN) → proxy `/api/*` devolvia **502**.
**Corrigido** (reconferido em 2026-12-09 23:33Z):

| Checagem | Resultado |
|---|---|
| `GET /api/store/brands` pelo painel | **200** · 10.866 B (mesmo corpo da API direta) |
| `POST /api/auth/admin-login` pelo painel (senha errada) | **401** `E-mail ou senha incorretos` (o proxy alcança a API) |
| `GET /api/admin/me` pelo painel | **401** `Não autenticado` |
| `GET /` do painel | **200** |
| `GET /healthz` na API | **200** `ok=true` |
| `GET /api/store/products?limit=1` | **200** `total=310` |
| Loja `/` e `/catalogo` | **200** |

Continua pendente **fora deste setor**: `A api` / `A admin` no Hostgator
(NXDOMAIN) — não bloqueia o painel (o proxy usa o alias Vercel), mas o link de
redefinição de senha ainda cai no WordPress legado.

## 10. Pendências que continuam fora deste gate

| Pendência | Quem resolve |
|---|---|
| Saldo real dos 308 produtos (hoje `physical = 0` no catálogo inteiro) | lojista |
| Preço de `LEG-15766`, `LEG-9622`, `LEG-11017` | lojista |
| 68 variações do legado com preço/estoque (chave `wc/v3` read-only) | lojista |
| Bucket `produtos` no Supabase + chave de serviço | lojista |
| Upload dos 765 arquivos e rewrite das 631 URLs | depois do apply |
| DNS `A api` / `A admin` (Hostgator) | lojista |
| Publicação dos 61 redirects: só `workflow_dispatch` com `environment=production` (Environment `production` id `27304571674`, required reviewer `RyanHenry29`, branch `master`), **sem autoaprovar o portão** | autorização do titular |

## 11. O que o deploy **não** pode fazer (permanentes)

- Não executar `confirmAndApply` sem autorização explícita do titular.
- Não aplicar DDL 032/033, não mexer em `migration_ledger`, não revogar acesso
  a `migration_ledger`.
- Não mover `DATABASE_URL` para a lista sensível, não criar `DB_POOL_MAX`.
- Não criar gateway real, não mexer em DNS.
- Não fazer upload no bucket nem reescrever URL de imagem fora da ordem.
- Não commitar a árvore suja de outro setor (`apps/store/**` tem 13 arquivos de
  outra IA).
- Valores financeiros em centavos; regras comerciais de uma única fonte
  (backend) — nunca hardcode em componente.

## 12. Artefatos do setor

| Arquivo | Conteúdo |
|---|---|
| `docs/migration/APPLY-2A-PACOTE.md` | pacote completo do gate (este setor, forma longa) |
| `docs/migration/APPLY-2A-PREFLIGHT.json` | pré-flight bruto (21 invariantes, 353 normalizações, fingerprint, diff, estoque, write-set) |
| `docs/migration/APPLY-2A-ROLLBACK-EVIDENCIA.json` | evidência do rollback (4/4 + guarda) |
| `docs/migration/APPLY-2A-EXECUCAO.json` | saída do gate (dry-run agora; execução após autorização) |
| `docs/migration/APPLY-2A-BACKUP-PIN.json` | pin versionado do backup vigente (fonte de verdade) |
| `scripts/prepare-2a-apply.mts` | ciclo completo: backup → rollback → pin → dry-run → comando |
| `docs/migration/RELATORIO-SETOR-MIGRACAO-2A.md` | este relatório único (para a IA que compacta e faz o deploy) |
| `docs/migration/rollback-2a-passagem.sql` | rollback transacional com guarda (661.776 B) |
| `docs/migration/catalogo-import-2a-passagem.csv` | artefato do apply (310 linhas) |
| `docs/migration/DECISOES_PENDENTES.md` | decisões pendentes + bloqueios |
| `docs/migration/README.md` | índice dos artefatos |
| `docs/CHECKLIST_OPERACIONAL_LANCAMENTO.md` | registro de execução 2026-12-09 |
| `docs/SETORES-MAPA-2026-12-10.md` | mapa de setores das 6 IAs e fronteiras |

## 13. Verificações de não-invasão (2026-12-10, 01:45Z)

| Verificação | Resultado |
|---|---|
| `sha256` do importador | `09f3e1a2…cbb6` — igual ao pin |
| `sha256` do CSV | `57dc8d2a…7d4` — igual ao pin |
| `git status` do importador | vazio — ninguém mexeu |
| Diff da frente de Logística (`schema.ts`/`migrate.ts`/`config.ts`) | só `shipments`, `shipping_webhook_events` e vars `MELHOR_ENVIO_*` — **zero** mudança nas 4 tabelas do write-set |
| Árvore suja | 13 arquivos em `apps/store` (outro setor), 4 em `apps/admin` + 2 novos de gateway (outro setor), 3 de schema/config/shared (outro setor), 9 meus |
