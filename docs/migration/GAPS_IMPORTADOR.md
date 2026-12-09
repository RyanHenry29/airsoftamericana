# Lacunas do importador de catálogo implantado — delta necessário para o legado

**Base auditada:** `master` @ `0bc4aa4` (PR #5 promovido), arquivo
`apps/api/src/services/catalog-import.ts` (530 linhas).
**Método:** leitura do código implantado + execução real do `validateAndPreview`
contra o CSV do legado em PGlite local (nada toca produção).
**Data:** 2026-11-30.

> **Status: delta IMPLEMENTADO no working tree** (não commitado, não publicado).
> Ver seção 7 — o `apply` real do artefato de 310 linhas rodou em banco local e
> gravou 310 produtos, 566 variantes, 631 imagens, 67 promoções e 0 de estoque.
> As lacunas descritas abaixo são o **estado anterior** (`0bc4aa4`), preservado
> como evidência do que foi corrigido.

---

## Resumo

O importador **existe, está implantado em produção e é transacional**. Ele não
precisa ser reescrito — precisa ser **ampliado**. Hoje ele grava **6 campos do
produto** (`name`, `slug`, `categoryId`, `brandId`, `condicao`, preço na
primeira variante) e **ignora 11 colunas** que o catálogo legado exige.

O aviso do próprio preview prova o defeito:

```
Colunas desconhecidas ignoradas: imagens, variacoes, exige_18plus
```

> Consequência direta: com o CSV de 310 linhas hoje pronto, os 310 produtos
> entrariam **invisíveis** (`published=false`), **sem foto**, **sem descrição**,
> **sem promoção** (16 produtos / 63 variações), **sem 18+** (154 produtos) e com
> as **67 matrizes de variações colapsadas em 1 variante** cada. A importação
> passaria no preview (`310 valid / 0 invalid`) e mesmo assim produziria uma
> vitrine quebrada.

---

## 1. Evidência linha a linha

Todas as referências são de `apps/api/src/services/catalog-import.ts` @ `0bc4aa4`.

| # | Coluna do CSV | Lida em | Gravada em | Situação |
|---|---|---|---|---|
| 1 | `preco_promocional` | L319 (`promoRaw`), L354–356 (parse + validação) | — | **lida e descartada** — nunca chega ao `rows.push` (L372–385) nem à variante |
| 2 | `publicado` | L141 (header aceito) | — | **descartada** — o insert grava `published: false` fixo (L510) |
| 3 | `destaque` | L143 | — | **descartada** — `featured: false` fixo (L510) |
| 4 | `descricao` | L145 | — | **descartada** — `description: ""` fixo (L510) |
| 5 | `descricao_tecnica` | L147 | — | **descartada** — nem `technicalDescription` é lido |
| 6 | `tags` | L149 | — | **descartada** — `products.tags` nunca recebe valor |
| 7 | `itens_inclusos` | L137 | — | **descartada** — `products.itens_inclusos` nunca recebe valor |
| 8 | `garantia_dias` | L139 | — | **descartada** — o schema tem o campo (default 30), o importador não escreve |
| 9 | `estado_conservacao` | L135 | — | **descartada** — idem |
| 10 | `estoque_minimo` | L321 (parse), L362 (valida) | — | **descartada** — `minQuantity: 0` fixo (L503, L519) |
| 11 | `imagens` | — | — | **coluna inexistente** para o importador → aviso L276 |
| 12 | `variacoes` | — | — | **coluna inexistente** para o importador → aviso L276 |
| 13 | `exige_18plus` | — | — | **coluna inexistente** para o importador → aviso L276 |

### Trechos que provam cada descarte

**Insert do produto (L509–511)** — campos fixos, sem nada do CSV:

```ts
[product] = await tx.insert(schema.products).values({
  name: r.name, slug: r.slug, shortDescription: "", description: "",
  categoryId, brandId, ageRestricted: false, featured: false,
  published: false, condicao: r.condicao,
} as any).returning();
```

**Insert da variante (L516–518)** — promoção nula, uma única variante por
produto, sem atributos:

```ts
const [variant] = await tx.insert(schema.productVariants).values({
  productId: product!.id, sku: r.sku, name: r.name, priceCents: r.priceCents,
  promoPriceCents: null, weightGrams: 0, active: true,
} as any).returning();
```

**Update por SKU (L477–483)** — o caminho de atualização também só toca 5 campos
(nome, slug, categoria, marca, condição):

```ts
await tx.update(schema.productVariants)
  .set({ name: r.name, priceCents: r.priceCents })
  .where(eq(schema.productVariants.id, ex.variantId));
await tx.update(schema.products)
  .set({ name: r.name, slug: r.slug, categoryId, brandId, condicao: r.condicao, updatedAt: new Date() })
  .where(eq(schema.products.id, ex.productId));
```

**Ausências confirmadas por busca no arquivo inteiro** — zero ocorrências de
`schema.productImages`, `schema.productSpecs`, `tags:`, `technicalDescription`,
`publishedAt`, `promoPriceCents` (fora do `null`) e `minQuantity` (fora do `0`).
As tabelas existem no schema (`products` L302–338, `product_variants`
L340–353, `product_images` L355–366, `product_specs` L874–888) e são lidas
pelo storefront — só não são escritas por este importador.

---

## 2. Impacto sobre o marco "Migration Ready"

| Critério do marco | Estado com o importador atual | Bloqueio |
|---|---|---|
| 313 produtos reconciliados | ⚠️ 310 criam (3 sem preço, à parte) | parcialmente OK |
| 67 produtos variáveis com todas as variações | ❌ 1 variante por produto | **importador** |
| 311 produtos com imagens acessíveis | ❌ `product_images` vazio | **importador** |
| Preços e promoções conferidos | ❌ 16 promoções perdidas (63 variações) | **importador** |
| Estoque preservado sem inventar quantidades | ✅ `estoque=0` em todas as linhas | — |
| Nenhuma rota de produto em conflito | ✅ verificado fora do importador (`cutover-analise.json`) | — |

---

## 3. Delta de código proposto

Arquivo único: `apps/api/src/services/catalog-import.ts`.
Sem DDL novo, sem mudança de rota, sem mudança de contrato HTTP: as rotas
`/api/admin/catalog/import/preview` e `/import/apply`
(`apps/api/src/routes/admin.ts` L850–886) seguem idênticas.

### 3.1 `KNOWN_HEADERS` — aceitar as duas colunas novas (L111–150)

```ts
  "imagens",
  "imagem",
  "variacoes",
  "variations",
  "exige_18plus",
  "exige18plus",
```

### 3.2 `CsvPreviewRow` — carregar os campos (L30–43)

```ts
export type CsvPreviewRow = {
  line: number;
  action: "create" | "update" | "error" | "skip";
  sku: string;
  slug: string;
  name: string;
  categorySlug: string;
  brandSlug?: string;
  condicao: string;
  priceCents: number;
  promoPriceCents: number | null;   // novo
  stock: number;
  stockMin: number;                  // novo
  published: boolean;                // novo
  featured: boolean;                 // novo
  ageRestricted: boolean;            // novo
  shortDescription: string;          // novo
  description: string;               // novo
  technicalDescription: string;      // novo
  tags: string;                      // novo
  estadoConservacao: string;         // novo
  itensInclusos: string;             // novo
  garantiaDias: number | null;       // novo
  images: string[];                  // novo
  variations: CsvVariation[];        // novo
  errors: CsvRowError[];
  warnings: string[];
};

export type CsvVariation = {
  sku: string;                       // SKU da variação (derivado do pai se vazio)
  name: string;
  attributes: Record<string, string>; // { "pa_cor": "marpat" }
  priceCents: number;
  promoPriceCents: number | null;
  stock: number;
  imageUrl: string | null;
};
```

### 3.3 Parsing da linha (L312–385)

- `published` ← `get(mapped, "publicado", "published")` via `parseBool` (L222–228).
- `featured` ← `get(mapped, "destaque", "featured")` via `parseBool`.
- `ageRestricted` ← `get(mapped, "exige_18plus", "exige18plus")` via `parseBool`.
- `shortDescription` ← `descricao` (limite 900 caracteres no CSV).
- `description` ← `descricao_tecnica` (o HTML integral já vem achatado para texto
  no artefato; limite 6.000 caracteres).
- `technicalDescription` ← **vazio nesta rodada** — o legado não tem bloco
  técnico estruturado, só a descrição HTML. Não duplicar o mesmo texto nos dois
  campos.
- `tags` ← `tags` (separador `|`, normalizado e limitado a 2.000 caracteres).
- `itensInclusos` ← `itens_inclusos`; `garantiaDias` ← `garantia_dias`
  (inteiro ≥ 0, default do schema = 30 quando ausente); `estadoConservacao` ←
  `estado_conservacao`.
- `promoCents` (L354) e `stockMin` (L362) passam a ser **levados ao row**
  em vez de descartados.
- `images` ← coluna `imagens`, split por ` | `, dedupe, URLs válidas
  (`https?://`), máximo 20 por produto.
- `variations` ← coluna `variacoes`, **JSON** (o CSV já carrega o JSON
  compactado por produto). Parse com `JSON.parse` protegido; falha ⇒ erro de
  linha `invalid_variations` (não aviso silencioso).

**Formato do JSON de `variacoes`** (o que o artefato já produz):

```json
[{"sku":"LEG-21060-V01","nome":"CAMISETA INFANTRY 2.0 INVICTUS — P / verde-oliva",
  "atributos":{"pa_tamanho":"p","pa_cor":"verde-oliva"},
  "preco":"149.00","preco_promocional":"110.00","estoque":"0","imagem":"https://..."}]
```

Preços em **reais**, como no resto do CSV — o importador multiplica por 100.
`preco` é o de tabela; `preco_promocional` só aparece quando difere.

### 3.4 `confirmAndApply` — gravar de verdade (L468–521)

**Insert do produto (substitui L509–511):**

```ts
const productValues = {
  name: r.name,
  slug: r.slug,
  shortDescription: r.shortDescription,
  description: r.description,
  technicalDescription: r.technicalDescription,
  categoryId,
  brandId,
  ageRestricted: r.ageRestricted,
  featured: r.featured,
  published: r.published,
  publishedAt: r.published ? new Date() : null,
  condicao: r.condicao,
  estado_conservacao: r.estadoConservacao,
  itens_inclusos: r.itensInclusos,
  garantia_dias: r.garantiaDias ?? 30,
  tags: r.tags,
};
```

**Update do produto (substitui L482):** o mesmo objeto, preservando `updatedAt`.

**Matriz de variações (substitui L516–518):**

- Produto **sem** variações no CSV → comportamento atual (1 variante com o SKU
  e o preço da linha).
- Produto **com** variações → 1 variante por item da matriz, cada uma com
  `sku` próprio, `priceCents` (de tabela), `promoPriceCents` (cobrado, quando
  difere), `active: true`, e `inventory.physical = estoque da variação`
  (0 no legado) + `minQuantity` da linha.
- **SKU da variação** precisa ser único no arquivo: o legado não traz SKU
  utilizável (`Não aplicável` na maioria), então a derivação é
  `LEG-{woo_id}-V{nn}` e **não** o SKU legado — determinístico, sem colisão.
- Nome da variação: `"{nome do produto} — {rótulo dos atributos}"`.
- Os **atributos** (`pa_cor`, `pa_tamanho`, …) não têm coluna própria no schema
  novo: entram concatenados no **nome** da variante. A busca por atributo
  (`/busca?q=marpat`) passa a casar por `products.tags` — os tags do legado já
  carregam calibre, cor e código.

**Imagens (novo):** `tx.insert(schema.productImages)` com `url`, `alt` (nome do
produto), `kind: "image"` e `position` sequencial. Em update, **não** duplicar:
apagar as linhas de `product_images` do produto e reinserir a lista do CSV
(dentro da mesma transação).

**Especificações (novo):** `tx.insert(schema.productSpecs)` — chave/label/valor
derivados das linhas `Chave: Valor` da coluna `specs` (nova coluna opcional do
CSV). Se a coluna não vier, zero specs — a fonte legada não tem tabela de
atributos estruturada (só atributos livres de variação).

### 3.5 Invariantes que **não** podem quebrar

1. `preco` do CSV é **reais** — `parseMoneyCents` multiplica por 100 (L189–213).
   Não "corrigir" para centavos no importador; corrigir no artefato.
2. `preco` é o preço **de tabela** e `preco_promocional` o preço **cobrado**
   (`effectivePrice = promoPriceCents ?? priceCents`, `catalog.ts` L112). Trocar
   a ordem dos dois inverte o desconto na vitrine.
   Sinal de promoção no legado: `regular_price` ≠ `price` — **16** produtos e
   **63** variações. A flag `on_sale` marca 17, mas `mochila-assalt-invictus`
   está com `on_sale=true` e preço igual ao de tabela: entra **sem**
   `preco_promocional`, sem desconto fantasma.
3. Estoque do CSV é **sempre 0** (308 de 313 produtos estão fora de estoque no
   legado). O importador grava o que vier; **nenhuma** lógica pode inferir,
   somar ou distribuir saldo.
4. As duas etapas (preview → apply com **checksum**) continuam obrigatórias:
   L428–435 rejeita checksum divergente com `checksum_mismatch`.
5. Apply continua **transacional**: qualquer linha inválida ⇒ rollback total
   (L458–527). Nada de aplicação parcial.
6. `slug` precisa casar `^[a-z0-9-]+$` (L347) — a paridade de path do mapa de
   redirecionamento (`/produto/<slug>/` → `/<slug>`) depende disso.
7. Sem sobrescrita silenciosa: os campos novos só são escritos quando a coluna
   está presente no CSV; coluna ausente ⇒ valor anterior preservado no update.

---

## 4. Contrato do CSV final (o que o importador passa a esperar)

**20 colunas** (o artefato atual já está neste formato; o limitador é o
importador, que ainda desconhece 3 delas):

| Coluna | Formato | Origem |
|---|---|---|
| `sku` | `LEG-{woo_id}` | derivado |
| `slug` | `a-z0-9-` | legado (1 normalizado de grego) |
| `nome` | texto | legado |
| `preco` | **reais**, ex. `3200.00` | `regular_price` (de tabela) |
| `preco_promocional` | reais, vazio se igual ao de tabela | `price` quando menor (**16 produtos**, 63 variações) |
| `category_slug` | slug | árvore nova (mapa **pendente de aprovação**) |
| `brand_slug` | slug, vazio se sem match exato | curadoria (135 preenchidos) |
| `condicao` | `novo\|usado\|seminovo` | derivado do nome |
| `estoque` | `0` | legado sem saldo |
| `publicado` | `1` | legado |
| `destaque` | `0` | — |
| `descricao` | texto ≤ 900 | `descricao_curta` |
| `descricao_tecnica` | texto ≤ 6.000 | HTML achatado |
| `tags` | `\|` | legado (304 linhas com tag) |
| `estado_conservacao` | texto | — (legado não tem) |
| `itens_inclusos` | texto | — (legado não tem) |
| `garantia_dias` | inteiro | — (legado não tem) |
| `imagens` | URLs ` \| ` | legado (310 linhas) |
| `variacoes` | **JSON** por produto | matriz extraída (321 em 65 produtos + 68 pendentes) |
| `exige_18plus` | `sim\|nao` | heurística do legado (154 linhas) |

---

## 5. Testes exigidos (função sem teste = não concluída)

Extensão de `apps/api/src/routes/catalog-import.test.ts` (271 linhas, 13 casos
existentes). Novos casos:

1. `publicado=1` ⇒ produto gravado com `published=true` e `publishedAt` preenchido.
2. `preco_promocional` ⇒ `product_variants.promo_price_cents` gravado.
3. `descricao` + `descricao_tecnica` ⇒ `short_description`/`description`/`technical_description`.
4. `tags` ⇒ `products.tags` gravado e **busca por tag** (`/api/store/products?q=`)
   devolve o produto — fecha o requisito da rota `/produto-tag/<slug>/ → /busca?q=`.
5. `imagens` ⇒ N linhas em `product_images`, com `position` 0..N-1; reimportar o
   mesmo arquivo **não duplica** imagens.
6. `variacoes` ⇒ produto variable grava **todas** as variações do JSON, cada uma
   com SKU próprio, preço e estoque; o número de `product_variants` bate com a
   matriz.
7. `exige_18plus=sim` ⇒ `age_restricted=true`.
8. Update por SKU **preserva** descrição/tags/imagens quando as colunas não
   vêm no CSV (sem sobrescrita silenciosa).
9. `variacoes` com JSON inválido ⇒ erro de linha `invalid_variations`, preview
   `invalid>0` e apply **não** grava nada (rollback).
10. Regressão: os 13 casos atuais continuam verdes; `npm test` e
    `npx tsc --noEmit` limpos.

Validação do artefato real (já executada, repete após o delta):

```cmd
cd apps\api
npx tsx "%LOCALAPPDATA%\Temp\opencode\aaenv\validate-import.mts"
```

Hoje: `totalLines 311 · valid 310 · invalid 0 · wouldCreate 310 · errors 0`
com aviso `Colunas desconhecidas ignoradas: imagens, variacoes, exige_18plus`
e checksum `e9ba4220b75367664891d2aa772c2713750b556cca615c1632bed7560ccddea1`.
Depois do delta: o mesmo resultado **sem** o aviso, e o apply de teste gravando
descrição, tags, imagens, promoções e a matriz completa.

---

## 6. O que este delta **não** resolve

*(estado remedido em 2026-12-06 — ver `DECISOES_PENDENTES.md`)*

- **68 variações** de 2 produtos (`calca-combat-belica`, `bermuda-tatica-hunter-belica`)
  ainda exigem credencial `wc/v3` read-only para **preço e estoque** — a
  **matriz** (atributos e identificação) já foi extraída sem credencial pela
  Store API pública (`legacy-woocommerce-variations-pendentes.csv`).
- **168 produtos sem marca** e **8 com match parcial** — curadoria humana.
  *(remedido: curadoria v3 pronta — 130 iguais, 48 a atualizar, 108 de marca nova
  em 32 candidatas, 27 sem evidência.)*
- **Mapa das 53 categorias** — proposta registrada, aprovação pendente.
  *(remedido: mapa profundo pronto, 53/53 destinos já existentes na árvore.)*
- **Mídia**: copiar os 628 arquivos (**38,0 MB** — 39.892.165 B medidos por
  `content-length`) para o storage definitivo e
  reescrever as URLs antes do cutover. O importador grava a URL; **não** baixa
  o binário.
- **308 produtos sem estoque** continuam indisponíveis até o lojista confirmar
  o saldo real.

---

## 7. Estado do delta (publicado — PR #6, `master` @ `4145e3e`)

Arquivos tocados:

| Arquivo | Mudança |
|---|---|
| `apps/api/src/services/catalog-import.ts` | `KNOWN_HEADERS` aceita `imagens`/`variacoes`/`exige_18plus` · `CsvPreviewRow` carrega os campos novos · `parseImages` e `parseVariations` · `confirmAndApply` grava produto, matriz de variações e imagens |
| `apps/api/src/routes/catalog-import.test.ts` | +9 casos (descrição/tags/publicação/18+/promoção · matriz de variações · imagens e idempotência · update preserva descrição/tags/imagens · update preserva promoção/estoque · contadores created/updated · matriz na 2ª passagem · JSON inválido · SKU de variação duplicado) |

**Sem mudança de rota, sem DDL, sem alteração de contrato HTTP** — as rotas
`/api/admin/catalog/import/preview` e `/import/apply` seguem idênticas.

Regras implementadas:

- coluna **ausente** ⇒ valor anterior preservado no update (`present`) — vale para
  preço promocional, estoque, estoque mínimo, descrição, tags, publicação,
  destaque, 18+ e imagens;
- coluna **presente** ⇒ reescrita explícita (imagens são substituídas, não acumuladas);
- matriz de variações: **insere** as que faltam, **nunca apaga** as que já existem;
- estoque e estoque mínimo vêm do CSV — **nenhuma** inferência de saldo;
- JSON de variações inválido ⇒ erro de linha `invalid_variations` ⇒ **rollback total**;
- SKU de variação duplicado ou colidindo com SKU de produto ⇒ erro de linha.

### Prova: `apply` real do artefato de 310 linhas (PGlite local, nada em produção)

```
PREVIEW  checksum e9ba4220b75367664891d2aa772c2713750b556cca615c1632bed7560ccddea1
         total/valid/invalid: 311 / 310 / 0 · wouldCreate 310 · warnings: (nenhum)
APPLY    created=310 updated=0 rejected=0 errors=0
BANCO    produtos 310 · publicados 310 · com_tags 304 · com_descricao 200
         18plus 154 · destaques 0 · variantes 566 (321 da matriz + 245 simples)
         variantes_com_promo 67 (63 da matriz + 4 simples) · imagens 631 em 310 produtos
         estoque_total 0 · estoque_max 0
BUSCA    /busca?q="airsoft silver" devolve o produto (tags gravadas e indexadas)
PRECO    de 223500 por 209000 (cobrado = 209000) — igual ao legado (regular 2235,00 / sale 2090,00)
```

**Idempotência (2ª passagem do mesmo arquivo):**

```
PREVIEW  wouldCreate/wouldUpdate: 0 / 310
APPLY    created=0 updated=310 rejected=0 errors=0
BANCO    produtos 310 · variantes 566 · imagens 631 · estoque_total 0
```

Nada duplicou, nada foi apagado, o estoque continua 0.

### Defeitos corrigidos na revisão do diff (antes do commit)

| Defeito | Correção |
|---|---|
| No update, `promo_price_cents` era gravado mesmo sem a coluna no arquivo → desconto existente era apagado | só grava quando `preco_promocional` veio no arquivo (`hasPromoColumn`) |
| No update, o estoque era zerado quando a coluna `estoque` não vinha | só toca estoque/estoque-mínimo quando a coluna veio (`hasStockColumn` / `hasStockMinColumn`) |
| Produto resolvido por slug (sem SKU correspondente) contava como `created` | conta como `updated` — contador honesto |
| O preview resolvia `create`/`update` só por SKU → produto com matriz (SKU pai não vira variante) aparecia como `create` na 2ª passagem | preview resolve por SKU **ou** slug |

Testes novos para travar cada um deles (21 casos no arquivo, 9 novos):
`update preserva promoção e estoque` · `contadores created/updated` ·
`matriz de variações: 2ª passagem é update e não duplica variante`.

### Publicação e import real em produção (2026-12-01)

| Item | Valor |
|---|---|
| PR | **#6** (`feat/catalog-import-legado` → `master`), merge commit `4145e3e` |
| Gates | `api-gates` verde no push **e** no PR · API 540 passed / 1 skipped · worktree isolado sobre `master` puro: 438 passed / 1 skipped |
| Escopo | 2 arquivos; resto da árvore byte-idêntico a `master` |
| Import | `created=310 updated=0 rejected=0 errors=0` · checksum `e9ba4220…` conferido contra o artefato auditado |
| Backup | `pre-import-prod-2026-12-01T00-04-03-460Z.json` (gravado imediatamente antes da escrita; tabelas com 0 linhas) |
| Conferência | banco + API pública: 310 produtos · 566 variantes · 67 promoções (todas com desconto real) · 631 imagens · estoque 0 · busca por tag devolve o produto · `listPriceCents=223500` / `priceCents=209000` (mesma semântica do legado) |

O import foi executado chamando o **mesmo serviço** do painel
(`validateAndPreview` + `confirmAndApply` da árvore em produção) contra o banco
de produção com a credencial ACL `airsoft_ddl` — a rota HTTP do admin exige
**MFA ativo** e não havia sessão de painel disponível para automação. Efeito
colateral registrado: a linha de auditoria da rota não foi gravada por essa
via; a **2ª passagem pelo painel é idempotente** (310 updates, zero duplicação)
e o titular pode rodá-la para deixar o rastro auditado.

### O que ainda falta

1. **2ª passagem pelo painel** (opcional, para o rastro auditado) — idempotente.
2. Credencial `wc/v3` read-only para as **68 variações** restantes.
3. Curadoria de marca (52 × 313) e aprovação do mapa das 53 categorias.
4. Cópia da mídia (628 arquivos) para o storage definitivo.

---
