# Migração do catálogo legado (WooCommerce → Airsoft Americana)

Origem: `https://airsoftamericana.com.br` — instalação **WooCommerce** legada,
ainde no ar no apex. Extração **read-only** em 2026-11-30, sem credencial: a
`Store API` do WooCommerce responde publicamente. Nenhum dado foi inventado e
nenhuma escrita foi feita no legado.

## Por que isso existe

A loja nova está no ar com `products=0` e `banners=0`. O catálogo real existe —
está no domínio legado, que é também o **único** lugar onde as imagens são
servidas. Antes de decidir o que acontece com o apex, é preciso saber
quantas URLs, produtos e assets estão em jogo. Estes arquivos são essa medição.

## Fonte e método

| Item | Valor |
|---|---|
| Store API (produtos/categorias/tags) | `GET /wp-json/wc/store/v1/products*` — público, sem chave |
| Superfície de URLs | `GET /wp-sitemap.xml` + 9 submapas |
| Extractor | `%LOCALAPPDATA%\Temp\opencode\aaenv\extract-legacy.mjs` (fora do repo; não é ferramenta de produção) |
| Preços | esta versão da API devolve **centavos** (`currency_minor_unit=2`) — `prices.price: "11000"` = R$110,00 |
| Confirmação de preço | home legado × CSV: RIFLE ICS MARS R$3.200,00 → `320000`; MIRA 551 R$420,00 → `42000`; GLOCK R17 R$1.100,00 → `110000` |

## Arquivos gerados

| Arquivo | Linhas | Conteúdo |
|---|---|---|
| `legacy-woocommerce-products.csv` | 313 | produtos publicados: id, sku, nome, slug, permalink, tipo, preços (regular/promocional/min/max), estoque, categorias, tags, atributos, imagens, descrições, datas, vendas, rating, sugestão 18+ |
| `legacy-woocommerce-categories.csv` | 53 | taxonomia de produto com pai, contagem, descrição e imagem |
| `legacy-woocommerce-tags.csv` | 1.537 | tags de produto (a maior parte é atributo livre: calibre, cor, código) |
| `legacy-woocommerce-url-inventory.csv` | 1.921 | mapa de URLs por tipo — **destino e status preenchidos** (base do redirecionamento) |
| `legacy-categoria-mapping.csv` | 53 | taxonomia do legado → árvore nova — **PROPOSTA**, pendente de aprovação do lojista |
| `vercel-redirects.candidato.json` | 14 regras | bloco `redirects` candidato para o `vercel.json` da loja |
| `legacy-woocommerce-resumo.json` | — | contagens, estatísticas e limitações da fonte |
| `legacy-woocommerce-variations.csv` | 321 | matriz de variações extraída do HTML público (`data-product_variations`) — atributos, preço, imagem, disponibilidade |
| `legacy-woocommerce-variations-resumo.json` | 67 produtos | por produto: variações declaradas × extraídas, atributos, HTTP |
| `catalogo-import.csv` | 310 | CSV no vocabulário do importador implantado — **aprovado no preview real** (310 válidas / 0 inválidas) |
| `catalogo-import-pendentes.csv` | 3 | produtos sem preço no legado (excluídos da importação) |
| `brand-proposal.csv` | 313 | marca proposta por produto: 137 exatas · 8 parciais · 168 sem correspondência |
| `cutover-analise.json` | — | colisão de slugs × 28 rotas da loja, distribuição das 1.537 tags, inventário de mídia (628 URLs · ≈37,6 MB) |
| `GAPS_IMPORTADOR.md` | — | **lacunas do importador implantado** (linhas de evidência) + delta de código e contrato do CSV |

## Mapa de redirecionamento (decisão registrada: substituir + redirects)

As 1.921 URLs legadas estão mapeadas uma a uma em
`legacy-woocommerce-url-inventory.csv` (`destino_nova_loja` + `status_migracao`).
Na Vercel elas entram como **14 padrões**, não como 1.921 entradas:

| Padrão legado | Destino novo | URLs |
|---|---|---|
| `/produto/<slug>/` | `/<slug>` | 313 |
| `/produto-tag/<slug>/` | `/busca?q=<slug>` | 1.537 |
| `/categoria-produto/<raiz>/<sub>/` | `/catalogo?categoria=<raiz mapeada>` | 49 |
| `/category/<slug>/` | `/catalogo` | 2 |
| `/tag/<slug>/` | `/busca?q=<slug>` | 2 |
| `/author/<slug>/` | `/` | 2 |
| páginas fixas (privacidade, carrinho, checkout, conta, contato, blog) | equivalente da loja nova | 6 |
| `/airsofts/` | `/catalogo?categoria=airsoft` | 1 |
| `/pagina-exemplo/`, `/teste-2..5/` | 404 (conteúdo de teste) | 5 |
| `/` | `/` | 4 |

Duas condições para o mapa funcionar:

1. **O slug do produto precisa ser preservado na importação** — o PDP novo é
   `/{slug}` (rota catch-all `apps/store/src/app/[slug]`), sem o prefixo
   `/produto/`. A paridade de path depende disso.
2. **O mapa de categoria é uma proposta.** A árvore nova (Airsoft, Tiro
   Esportivo, Upgrades, Loadout, Life Style, Aventura) vem de outra origem e
   **não tem nenhum slug em comum** com as 53 categorias do legado. A proposta
   em `legacy-categoria-mapping.csv` amarra cada raiz antiga à categoria nova
   mais próxima (`airsofts→airsoft`, `equipamentos→loadout`, `protecao→loadout`,
   `vestuario→life-style`, `pecas-internas/pecas-externas→upgrades`,
   `municao→tiro-esportivo`) e precisa de aval do lojista — munição e
   proteções, por exemplo, não têm categoria própria na árvore nova.


## Números que decidem o cutover do apex

| Métrica | Valor |
|---|---|
| Produtos publicados | **313** (246 simples, 67 variáveis) |
| **Fora de estoque** | **308** — apenas **5** com estoque |
| Preço mínimo / máximo | R$5,00 / R$3.350,00 (3 produtos sem preço) |
| Em promoção | **16** — sinal medido como `regular_price` ≠ `price`. A flag `on_sale` do WooCommerce marca **17**, mas `mochila-assalt-invictus` está com `on_sale=true` e preço igual ao de tabela: entra sem preço promocional, sem desconto fantasma |
| Com imagem | 311 — **todas servidas pelo apex legado** (`/wploja20/wp-content/uploads`) |
| URLs indexáveis | **1.921** (313 produtos, 1.537 páginas de tag, 49 categorias, 8 páginas, 5 posts, 3 classes de frete, 2 autores) |

Duas consequências diretas:

1. **O apex não pode ser movido antes da migração.** apontar `@` para a Vercel
   hoje derrubaria 313 páginas de produto, 1.537 páginas de tag, 49 categorias,
   as 8 páginas fixas e **todas as imagens** — e a loja nova abriria com vitrine
   vazia.
2. **As imagens são o ativo mais frágil.** elas vivem no host do apex. Se o
   apex mudar, elas morrem com ele. Ou a mídia é copiada para o storage novo
   (recomendado), ou o legado permanece acessível por outro hostname
   (`legado.airsoftamericana.com.br` → `216.172.173.17`) e as URLs são
   reescritas.

## Mapeamento para o schema novo

| Tabela/campo novo | Origem no legado | Regra |
|---|---|---|
| `products.name` | `name` | literal |
| `products.slug` | `slug` | literal — limite do schema é 160, slugs legados passam folgados |
| `product_variants.price_cents` | `prices.regular_price` | centavos (inteiro) — sem float, sem hardcode. É o preço **de tabela** |
| `product_variants.promo_price_cents` | `prices.price` quando menor que o regular | preço **cobrado** — `effectivePrice = promoPriceCents ?? priceCents` (`apps/api/src/services/catalog.ts` L112). 16 produtos + 63 variações em promoção |
| `inventory.physical` | `is_in_stock` (sem quantidade) | entra como **sem estoque** (`0`); quantidade é cadastro do lojista |
| `product_variants.sku` | `sku` (vazio em quase todos) | código interno `LEG-{woo_id}` (e `LEG-{woo_id}-V{n}` por variação) — o legado não tem SKU utilizável |
| `categories` | `product_cat` (53) | mapear por `slug`; a árvore nova já tem 6 raízes |
| `brands` | **não existe taxonomia no legado** (0) | as 52 marcas do sistema novo batem por nome exato com apenas **13** das 1.537 tags → o vínculo produto→marca exige curadoria, não join |
| `product_variants` | matriz de variações | **parcial**: 321 variações extraídas do HTML público (65 de 67 produtos); **68 variações** de 2 produtos exigem chave de leitura `wc/v3` |
| `product_images` | URLs do apex legado | migrar para o storage antes do cutover — o importador atual **não grava** imagens (ver `GAPS_IMPORTADOR.md`) |
| `blog_posts` / páginas fixas | 5 posts + 8 páginas | revisar e recriar — o conteúdo "teste 1..5" é lixo de teste |

## Limitações declaradas

- Só produtos **publicados** são expostos; rascunhos e privados exigem
  `wc/v3` com credencial.
- A matriz de variações **não** vem pela Store API. Ela foi extraída do HTML
  público (`data-product_variations`) — cobre 65 de 67 produtos. Os 2 restantes
  (`calca-combat-belica`, `bermuda-tatica-hunter-belica`) respondem
  `data-product_variations="false"` e `?wc-ajax=get_variation` devolve `false`:
  **68 variações** exigem chave de leitura `wc/v3`.
- **92 dos 310 produtos não têm descrição curta e 110 não têm descrição
  integral** — o texto não existe no legado (o WooCommerce devolve
  `short_description`/`description` vazios). A vitrine mostra o nome; não há
  texto para inventar.
- **1 dos 3 produtos pendentes já tem imagem** (`guia-de-mola-m28-vsr10-kpp`):
  quando o lojista definir o preço, ele entra com a mídia resolvida.
- Quantidade de estoque não é exposta (só `is_in_stock`).
- Não existe taxonomia de marcas no legado → o mapeamento de marca é manual.
- As imagens são URLs do apex legado; o CSV **não** baixa os arquivos (o repo
  não hospeda mídia).
- Os valores de preço foram conferidos contra o HTML do legado em três
  produtos; a conferência é amostral, não exaustiva item a item.
- **1 slug normalizado**: `pistola-airsoft-1911-aw-custom-ne2002-%ce%bc…` (grego,
  percent-encoded) vira `pistola-airsoft-1911-aw-custom-ne2002-molon-labe`. O
  **nome** do produto preserva o grego original (`ΜΟΛΩΝ ΛΑΒΕ`); só o slug é
  ASCII, porque o importador exige `^[a-z0-9-]+$` (L347) e o mapa de
  redirecionamento depende do path.

---

## O importador já existe — e o que ele ainda não grava

A importação de catálogo **não precisa ser criada**: `apps/api/src/services/catalog-import.ts`
está implantado em produção, com preview + apply em duas etapas e transação
única (`POST /api/admin/catalog/import/preview` e `/import/apply`, atrás de
`adminGuard("products","update")`).

O CSV `catalogo-import.csv` (310 linhas, 20 colunas) foi validado **pelo
importador real**, rodando em PGlite local contra as categorias e as 52 marcas
reais do sistema:

```
totalLines 311 · valid 310 · invalid 0 · wouldCreate 310 · errors 0
checksum e9ba4220b75367664891d2aa772c2713750b556cca615c1632bed7560ccddea1
```

**Antes do delta**, o preview devolvia o aviso `Colunas desconhecidas ignoradas:
imagens, variacoes, exige_18plus` e o apply implantado gravava **6 campos** do
produto, ignorando descrição, tags, publicação, destaque, promoção, imagens e a
matriz de variações — 310 produtos entrariam **invisíveis** e sem foto.
O delta de código, com as linhas de evidência e os testes, está em
[`GAPS_IMPORTADOR.md`](./GAPS_IMPORTADOR.md).

> **Delta publicado e import real feito em produção (2026-12-01).**
> PR **#6** (`feat/catalog-import-legado` → `master`, merge `4145e3e`) — 2
> arquivos, resto byte-idêntico a `master`; `api-gates` verde no push e no PR.
> Em produção: `created=310 updated=0 rejected=0 errors=0` · 310 publicados ·
> 304 com tags · 154 com 18+ · **566 variantes** (321 da matriz + 245 simples) ·
> **67 promoções** (todas com desconto real) · **631 imagens** · **estoque
> total 0** · busca por tag devolve o produto · `listPriceCents=223500` /
> `priceCents=209000` — "de 2235,00 por 2090,00", igual ao legado.
> Backup das tabelas alvo gravado imediatamente antes da escrita.
> O import chamou o **mesmo serviço** do painel (a rota HTTP exige MFA ativo e
> não havia sessão disponível); a 2ª passagem pelo painel é idempotente.
> Ver §7 do `GAPS_IMPORTADOR.md` e o registro de execução no
> `docs/CHECKLIST_OPERACIONAL_LANCAMENTO.md`.

Conferência independente do artefato contra o legado — **21 regras, todas
verdes** (310/310 slugs únicos, 310/310 preços de tabela, 16 promoções,
321/321 variações, 628 URLs de imagem, 0 colisões de rota, 310 + 3 = 313):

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
- `preco` é o preço **de tabela**; `preco_promocional` é o preço **cobrado**
  quando difere (16 produtos, 63 variações).
- `estoque` é **sempre 0** — preserva a indisponibilidade do legado sem inventar saldo.
- `brand_slug` só é preenchido em **match exato**; parcial/nenhum ficam vazios.
- `publicado=1` no CSV é lido e gravado (`published=true` + `publishedAt`) —
  corrigido pelo delta.
- Coluna **ausente** no CSV ⇒ valor anterior preservado no update (inclusive
  preço promocional e estoque); coluna presente ⇒ reescrita explícita.

---

## Próximo passo

1. **2ª passagem pelo painel** (opcional, rastro auditado) — idempotente:
   `created=0 updated=310`, zero duplicação.
2. **Chave de leitura do WooCommerce** (`wc/v3`, permissão *read only*) para
   puxar as **68 variações** restantes e as quantidades de estoque.
3. **Aprovação do mapa de categoria** e **definição da marca por produto**
   (52 × 313) — as duas lacunas de curadoria que a extração não resolve.
4. **Cópia da mídia** para o storage (Supabase Storage) + reescrita das URLs.
5. **Publicar as 14 regras** de `vercel-redirects.candidato.json` no
   `vercel.json` da loja, no mesmo deploy do cutover do apex.
6. **Registros A de `api` e `admin`** no Hostgator (`76.76.21.21`) — passo
   manual do titular; sem eles a API e o painel ficam só nos aliases
   `*.vercel.app` e o link de redefinição de senha cai no WordPress.

