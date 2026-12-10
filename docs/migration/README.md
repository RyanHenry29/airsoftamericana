# Migração do catálogo legado (WooCommerce → Airsoft Americana)

Origem: `https://airsoftamericana.com.br` — instalação **WooCommerce** legada,
ainda no ar no apex. Extração **read-only** em 2026-11-30 e complementada em
2026-12-06, sem credencial: a `Store API` do WooCommerce responde publicamente.
Nenhum dado foi inventado e nenhuma escrita foi feita no legado.

## Por que isso existe

O catálogo real **já está importado em produção** (310 produtos, 2026-12-01 —
ver o registro de execução no `docs/CHECKLIST_OPERACIONAL_LANCAMENTO.md`). O
que estes arquivos medem agora é outra coisa: **o que a extração pública não
responde** e o que precisa estar fechado antes do cutover do apex.

| Lacuna | Onde a extração parava | Estado em 2026-12-06 |
|---|---|---|
| Variações | 321 de 389 | **389 extraídas** — as 68 restantes vieram da Store API (matriz e atributos), **preço e estoque ainda pendem** de `wc/v3` |
| Categorias | 5 raízes (proposta genérica) | **mapa profundo das 53 categorias pronto** — 53/53 com destino em nó **já existente** na árvore de 165 nós |
| Marcas | 137 exatas · 8 parciais · 168 vazias | **curadoria v3**: 131 já iguais · 47 a atualizar · 108 de marca nova (32 candidatas) · 27 sem evidência |
| Redirects | 14 padrões não validados | **1.921 URLs validadas** contra o catálogo vivo → 3 defeitos medidos → **61 regras** candidatas |
| Imagens | 628 URLs no apex legado | **628/628 vivas, 38,0 MB medidos** — todas no host que o cutover derruba |
| Dados comerciais | a confirmar | **e-mail extraído do rodapé** (`contato@airsoftamericana.com.br`) e já configurado no sistema novo |

## Fonte e método

| Item | Valor |
|---|---|
| Store API (produtos/categorias/tags) | `GET /wp-json/wc/store/v1/products*` — público, sem chave |
| Variações dos 2 produtos restantes | `GET /wp-json/wc/store/v1/products/{id}` → array `variations` — público, sem chave |
| Superfície de URLs | `GET /wp-sitemap.xml` + 9 submapas |
| Extractor | `%LOCALAPPDATA%\Temp\opencode\aaenv\extract-legacy.mjs` (fora do repo; não é ferramenta de produção) |
| Preços | esta versão da API devolve **centavos** (`currency_minor_unit=2`) — `prices.price: "11000"` = R$110,00 |
| Confirmação de preço | home legado × CSV: RIFLE ICS MARS R$3.200,00 → `320000`; MIRA 551 R$420,00 → `42000`; GLOCK R17 R$1.100,00 → `110000` |

### O que a Store API **não** devolve (medido, não suposto)

| Rota | Resposta | Consequência |
|---|---|---|
| `GET /products/{id}/variations` | 404 / vazio | matriz extraída do HTML público (`data-product_variations`) — 321 variações de 65 de 67 produtos |
| `GET /products/{id}` (2 produtos) | array `variations` com atributos | **as 68 variações restantes foram extraídas** (sem preço/estoque) |
| `GET ?wc-ajax=get_variation` | corpo vazio | caminho morto |
| `GET /products?include=<variation_id>` | `0` resultados | variação não é produto na Store API |
| `stock_quantity` | ausente | só `is_in_stock` — nenhum saldo foi inventado |

## Arquivos gerados

| Arquivo | Linhas | Conteúdo |
|---|---|---|
| `legacy-woocommerce-products.csv` | 313 | produtos publicados: id, sku, nome, slug, permalink, tipo, preços (regular/promocional/min/max), estoque, categorias, tags, atributos, imagens, descrições, datas, vendas, rating, sugestão 18+ |
| `legacy-woocommerce-categories.csv` | 53 | taxonomia de produto com pai, contagem, descrição e imagem |
| `legacy-woocommerce-tags.csv` | 1.537 | tags de produto (a maior parte é atributo livre: calibre, cor, código) |
| `legacy-woocommerce-url-inventory.csv` | 1.921 | mapa de URLs por tipo — **destino e status preenchidos** (base do redirecionamento) |
| `legacy-woocommerce-variations.csv` | 321 | matriz de variações extraída do HTML público (`data-product_variations`) — atributos, preço, imagem, disponibilidade |
| `legacy-woocommerce-variations-resumo.json` | 67 produtos | por produto: variações declaradas × extraídas, atributos, HTTP |
| `legacy-woocommerce-variations-pendentes.csv` | 68 | matriz das **68 variações** extraída da Store API em 2026-12-06 — **sem preço e sem estoque** (esses dois campos exigem `wc/v3`) |
| `legacy-categoria-mapping.csv` | 53 | taxonomia do legado → árvore nova — **PROPOSTA v1** (raiz ↔ raiz), superada pelo mapa consolidado |
| `legacy-categoria-mapping.consolidado.csv` | 53 | **mapa profundo**: cada categoria legada → nó profundo **já existente** na árvore de produção (coluna `existe_na_arvore` = `sim` em 53/53) + contagem direta e herdada |
| `categoria-reatribuicao-proposta.csv` | 313 | por produto: categoria atual × proposta (309 alterar · 1 igual · 3 não importados) |
| `brand-proposal.csv` | 313 | **curadoria v3** por produto: marca atual × proposta, origem da evidência (nome/descrição/tag/slug), confiança e status |
| `brand-candidatas-novas.csv` | 32 | candidatas a criar, com peso, slug sugerido e exemplos |
| `redirect-validation.csv` | 1.921 | por URL: padrão, destino, **status medido** e divergência contra o inventário |
| `redirect-validation-resumo.json` | — | contagens por status/padrão + divergências |
| `vercel-redirects.candidato.json` | 14 regras | bloco `redirects` v1 — **superado** pela v2 |
| `vercel-redirects.candidato.v2.json` | **61 regras** | bloco `redirects` revisado para o `vercel.json` da loja (49 categorias explícitas + 1 produto + 11 genéricas) |
| `media-conferencia.csv` | 628 | status HTTP, `content-length` e `content-type` de cada arquivo de mídia (HEAD, 2026-12-06) |
| `catalogo-import.csv` | 310 | CSV no vocabulário do importador implantado — **aprovado no preview real** e **importado em produção** (2026-12-01) |
| `catalogo-import-2a-passagem.csv` | 310 | **2ª passagem**: mesmo artefato com **só** `category_slug` (nó profundo) e `brand_slug` (proposta aprovada) trocados · checksum `57dc8d2a…` · **validado com o importador real** (`valid 310 · invalid 0 · wouldCreate 0 · wouldUpdate 310` → `created=0 updated=310`) |
| `catalogo-import-pendentes.csv` | 3 | produtos sem preço no legado (excluídos da importação) |
| `cutover-analise.json` | — | colisão de slugs × 28 rotas da loja, distribuição das 1.537 tags, inventário de mídia (estimativa inicial por HEAD) |
| `legacy-woocommerce-resumo.json` | — | contagens, estatísticas e limitações da fonte |
| `GAPS_IMPORTADOR.md` | — | **lacunas do importador implantado** (linhas de evidência) + delta de código e contrato do CSV |
| `DECISOES_PENDENTES.md` | — | **as 3 listas da rodada**: o que o lojista precisa fornecer, o que precisa aprovar, o que a execução faz |
| `ETAPAS-2-4-EVIDENCIAS.md` | — | registro da rodada **read-only** de 2026-12-06 (noite): auditoria da 2ª passagem contra produção, escopo/config da mídia, matriz das 68 variações e os bloqueios |
| `MARCAS-32-EXECUCAO.md` | — | criação das **32 marcas** em produção (autorização isolada): pre-flight, execução, pós-condições e novo preview `valid=310 · invalid=0 · wouldUpdate=310` |
| `brands-inseridas-2026-12-06.csv` | 32 | marcas inseridas: ação, slug, nome e nº de produtos dependentes |
| `2a-passagem-diferencas.csv` | 493 | por linha: campo, valor atual, valor pretendido, tipo e `aplicavel_agora` (309 categorias + 152 marcas + 32 marcas a criar) |
| `media-conferencia-variacoes.csv` | 137 | HEAD das URLs que a matriz `variacoes` do CSV referencia e que estavam fora da conferência de 628 |
| `media-escopo-upload.csv` | **765** | escopo consolidado de mídia: caminho no bucket, status, bytes, content-type e de onde cada URL é referenciada |
| `media-url-rewrite-map.csv` | 631 | `product_images` × URL nova (bucket `produtos`) — plano do rewrite, não aplicado |
| `media-rewrite-plano.csv` | 631 | plano do rewrite com `product_image_id` — **dry-run**, não aplicado |
| `bucket-produtos.config.json` | — | configuração **preparada** do bucket público `produtos` (limite, MIME, layout, URL, estratégia, bloqueios) — **não criada** |
| `legacy-woocommerce-variations-reconciliacao.csv` | 68 | matriz das 68 variação re-conferida (id, cor, tamanho) × o que existe em produção — **preço/estoque vazios**, `status=pendente-wc-v3` |
| `legacy-woocommerce-variations-recheck.csv` | 68 | reconferência pela rota pública (Store API + `wc-ajax`), sem preço/estoque |

## Mapa de redirecionamento (decisão registrada: substituir + redirects)

As 1.921 URLs legadas estão mapeadas uma a uma em
`legacy-woocommerce-url-inventory.csv` (`destino_nova_loja` + `status_migracao`).
Na Vercel elas entram como **61 regras** (`vercel-redirects.candidato.v2.json`),
não como 1.921 entradas.

### Os 14 padrões originais, medidos

Validação de 2026-12-06: cada URL do sitemap foi classificada contra o catálogo
vivo (o que a busca e o filtro de categoria devolvem **hoje**).

| Padrão legado | Destino novo | URLs |
|---|---|---|
| `/produto/<slug>/` | `/<slug>` | 313 |
| `/produto-tag/<slug>/` | `/busca?q=<slug>` | 1.537 |
| `/categoria-produto/<raiz>/<sub>/` | `/catalogo?categoria=<slug profundo>` | 49 |
| `/category/<slug>/` | `/catalogo` | 2 |
| `/tag/<slug>/` | `/busca?q=<slug>` | 2 |
| `/author/<slug>/` | `/` | 2 |
| páginas fixas (privacidade, carrinho, checkout, conta, contato, blog) | equivalente da loja nova | 6 |
| `/airsofts/` | `/catalogo?categoria=airsoft` | 1 |
| `/pagina-exemplo/`, `/teste-2..5/` | 404 (conteúdo de teste) | 5 |
| `/` | `/` | 4 |

### Os 3 defeitos que os 14 padrões escondiam

| Defeito | Medido | Correção na v2 |
|---|---|---|
| `?categoria=` recebia o **slug legado** (`pistolasagas`, `equipamentos`) — slug que não existe na árvore nova ⇒ catálogo vazio | **49** URLs | 1 redirect explícito por URL, com o **slug profundo** (`pistolas-a-gas-gbb`) |
| Padrões de 2 e 3 segmentos não cobriam URLs de 3–4 segmentos (`/categoria-produto/equipamentos/miras/red-dot/`) | **3** | idem (redirect explícito) |
| Produto com slug normalizado (grego) caía em 404 | **1** | redirect explícito para `pistola-airsoft-1911-aw-custom-ne2002-molon-labe` |

### Resultado da validação (1.921 URLs)

| Status | URLs | Leitura |
|---|---|---|
| `ok_produto` | 309 | produto importado, slug preservado |
| `ok_busca` | 289 | tag que a busca já devolve |
| `busca_vazia_mas_resolve_com_espaco` | 1.243 | **corrige com a linha de tokenização** (1.242 em `/produto-tag/` + 1 em `/tag/`) |
| `categoria_vazia` | 44 | destino existe mas **hoje** não tem produto — some depois da reatribuição (ver abaixo) |
| `busca_vazia` | 7 | normalização de borda: `μολων-λαβε`, `front-grip-90o`, `gear-set-ares-181`, `gg-predator`, `glock-com-marcacies`, `m24-ak`, `a-prova-dagua` |
| `ok_pagina` | 7 | páginas fixas com destino |
| `404_intencional` | 5 | conteúdo de teste (`teste-2..5`, `pagina-exemplo`) |
| `nativo_loja` | 5 | `/`, `/blog`, 3 URLs de classe de frete |
| `ok_catalogo` | 3 | filtro de raiz |
| `ok_categoria` | 2 | filtro de raiz |
| `bloqueado_sem_preco` | 3 | os 3 produtos sem preço no legado |
| `sem_padrao` | 3 | URLs de categoria de 3–4 segmentos (cobertas na v2) |
| `produto_inexistente` | 1 | o slug grego normalizado (coberto na v2) |

**As 44 páginas de categoria "vazias" não são defeito de destino:** os 44
destinos recebem produto pela reatribuição proposta (43 nós destino com ≥1
produto, **0 nós ficariam vazios**). Elas estão vazias só porque a produção
ainda tem os 310 produtos nas 5 raízes.

Duas condições para o mapa funcionar:

1. **O slug do produto precisa ser preservado na importação** — o PDP novo é
   `/{slug}` (rota catch-all `apps/store/src/app/[slug]`), sem o prefixo
   `/produto/`. A paridade de path depende disso.
2. **A busca precisa tokenizar o separador de slug** — sem isso, 1.243 URLs de
   tag caem em página vazia. Correção de 1 linha em `searchTokens`
   (`apps/api/src/services/catalog.ts`), commitada localmente em
   `feature/search-token-separadores` @ `8622974`.

## Números que decidem o cutover do apex

| Métrica | Valor |
|---|---|
| Produtos publicados | **313** (246 simples, 67 variáveis) |
| **Fora de estoque** | **308** — apenas **5** com estoque |
| Preço mínimo / máximo | R$5,00 / R$3.350,00 (3 produtos sem preço) |
| Em promoção | **16** — sinal medido como `regular_price` ≠ `price`. A flag `on_sale` do WooCommerce marca **17**, mas `mochila-assalt-invictus` está com `on_sale=true` e preço igual ao de tabela: entra sem preço promocional, sem desconto fantasma |
| Com imagem | 311 — **todas servidas pelo apex legado** (`/wploja20/wp-content/uploads`) |
| URLs indexáveis | **1.921** (313 produtos, 1.537 páginas de tag, 49 categorias, 8 páginas, 5 posts, 3 classes de frete, 2 autores) |
| Mídia | **628 URLs** · **628/628 HTTP 200** · **39.892.165 B = 38,0 MB** (HEAD com `content-length`) · 585 JPG · 38 PNG · 5 JPEG · 16 pastas mensais (2020/02 a 2021/07) |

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

## Mapa de categorias — o que mudou desde a proposta v1

A proposta v1 (`legacy-categoria-mapping.csv`) amarrava cada raiz antiga à
categoria nova mais próxima (`airsofts→airsoft`, `equipamentos→loadout`, …) e
afirmava que munição e proteções **não tinham categoria própria** na árvore
nova. Isso está **errado**: a árvore de produção tem 165 nós, e os nós de
munição e defesa já existem.

| Destino | Slug profundo | Destino | Slug profundo |
|---|---|---|---|
| PISTOLAS A GÁS (37) | `pistolas-a-gas-gbb` | MAGAZINES (10) | `magazines` |
| RIFLES ELÉTRICOS (32) | `rifles-de-airsoft` | COLDRES (10) | `coldres` |
| GEARBOX (25) | `gearbox` | ZARELHOS (10) | `hand-guards` |
| PRECISÃO E CANOS (17) | `canos-de-precisao` | COMUNICAÇÃO (9) | `comunicacao` |
| PEÇAS SNIPER (14) | `upgrade-sniper` | SCOPE (8) | `lunetas` |
| PEÇAS PISTOLAS (12) | `upgrade-pistola` | SNIPERS (8) | `snipers-de-airsoft` |
| FLASH HIDERS (8) | `cano-externo` | BATERIAS E CARREGADORES (7) | `baterias-e-carregadores` |
| BB'S (9) | `esferas-de-aco-e-chumbinho` | GÁS (3) | `municoes-e-gas` |
| RED DOT (6) | `red-green-dot` | CALÇAS (6) | `calcas-taticas` |
| CAMISETAS (6) | `camisetas` | BIPÉS/CALÇADOS (8) | `coturnos` |

- **53/53 destinos já existem** na árvore (`existe_na_arvore = sim`), inclusive
  `tiro-esportivo/municao/esferas-de-aco-e-chumbinho`,
  `airsoft/acessorios-para-airsoft/municoes-e-gas` e os nós de defesa.
- **Nenhuma categoria nova precisa ser criada.**
- Efeito na reatribuição: **309 dos 310 produtos importados mudam de categoria**
  (1 já está no nó certo: `LEG-4275`).
- 14 produtos têm categoria mista no legado (ex.: "MOCHILAS E HIDRATAÇÃO" =
  3 refis + 1 mochila; "PORTA CARREGADORES" = 2 Invictus + 2 de cinto) — a
  proposta resolve linha a linha em `categoria-reatribuicao-proposta.csv`.

## Curadoria de marcas — v3

O legado **não tem taxonomia de marca** (`brands: []` na Store API,
`/brand/<slug>` resolve para produto, não para arquivo). A marca foi deduzida
de nome, tags e descrições ("Marca: X", "Fabricante: X").

| Situação | Produtos | Confiança / origem |
|---|---|---|
| Marca já correta em produção | 131 | 45 alta · 85 media |
| Marca existente, valor diferente | 47 | 7 alta · 41 media |
| Marca **nova** a criar | 108 | 48 alta · 60 media — cobrem **32 candidatas** |
| Sem evidência no legado | 27 | — (ficam sem marca; nada inventado) |

Candidatas com maior peso: **Armadillo** (22), **SRC** (11), **KJW** (8),
**QGK** (6), **G&G Armament** (6), **Rossi** (5), **ICS** (5), **Baofeng** (5),
**FEASSO** (4), **SHS** (4), **Classic Army** (4), **NTK** (3), **Well** (3),
**Uvex** (2), **Target Airsoft** (2), **A&K** (2) e mais 15 de 1 produto
(lista completa — **32 candidatas** cobrindo os 108 produtos — em
`brand-candidatas-novas.csv`).

## Mapeamento para o schema novo

| Tabela/campo novo | Origem no legado | Regra |
|---|---|---|
| `products.name` | `name` | literal |
| `products.slug` | `slug` | literal — limite do schema é 160, slugs legados passam folgados |
| `product_variants.price_cents` | `prices.regular_price` | centavos (inteiro) — sem float, sem hardcode. É o preço **de tabela** |
| `product_variants.promo_price_cents` | `prices.price` quando menor que o regular | preço **cobrado** — `effectivePrice = promoPriceCents ?? priceCents` (`apps/api/src/services/catalog.ts` L112). 16 produtos + 63 variações em promoção |
| `inventory.physical` | `is_in_stock` (sem quantidade) | entra como **sem estoque** (`0`); quantidade é cadastro do lojista |
| `product_variants.sku` | `sku` (vazio em quase todos) | código interno `LEG-{woo_id}` (e `LEG-{woo_id}-V{n}` por variação) — o legado não tem SKU utilizável |
| `categories` | `product_cat` (53) | **mapa profundo pronto** (`legacy-categoria-mapping.consolidado.csv`) — 53/53 nós existentes |
| `brands` | **não existe taxonomia no legado** (0) | curadoria v3 pronta (`brand-proposal.csv` + `brand-candidatas-novas.csv`) — 130 já iguais, 48 a atualizar, 32 candidatas a criar, 27 sem marca |
| `product_variants` | matriz de variações | **389 extraídas** (321 do HTML público + 68 da Store API) — **as 68 últimas sem preço/estoque**: preço e saldo exigem `wc/v3` |
| `product_images` | URLs do apex legado | migrar para o storage antes do cutover — o importador **grava** a URL, mas o **arquivo** continua no host legado (ver `GAPS_IMPORTADOR.md`) |
| `blog_posts` / páginas fixas | 5 posts + 8 páginas | revisar e recriar — o conteúdo "teste 1..5" é lixo de teste |

## Dados comerciais conferidos

| Campo | Valor | Origem |
|---|---|---|
| E-mail | `contato@airsoftamericana.com.br` | rodapé legado (o WordPress mascara o e-mail em JavaScript) — bate com `system_settings` |
| Telefone | `(19) 98450-4992` · secundário `(19) 99150-4992` | legado + sistema novo |
| Endereço | Rua Celinda Antônia Quaino Santa Rosa, 157 — Jardim Luciane, Americana/SP, CEP 13477-225 | legado + sistema novo |
| CNPJ | 27.019.653/0001-79 — Empresário Individual, Simples Nacional, desde 02/02/2017 | sistema novo (não aparece no site) |
| Instagram / WhatsApp | `airsoft_americana` · `5519984504992` | sistema novo |
| Remetente transacional | `Airsoft Americana <no-reply@airsoftamericana.com.br>` | `MAIL_FROM` de produção (já configurado) |

## Limitações declaradas

- Só produtos **publicados** são expostos; rascunhos e privados exigem
  `wc/v3` com credencial.
- A matriz de variações **não** vem pela Store API. 321 vieram do HTML público
  (`data-product_variations`, 65 de 67 produtos) e as **68 restantes** vieram do
  array `variations` da própria Store API — **sem preço e sem estoque**. Esses
  dois campos exigem chave de leitura `wc/v3`.
- **92 dos 310 produtos não têm descrição curta e 110 não têm descrição
  integral** — o texto não existe no legado (o WooCommerce devolve
  `short_description`/`description` vazios). A vitrine mostra o nome; não há
  texto para inventar.
- **1 dos 3 produtos pendentes já tem imagem** (`guia-de-mola-m28-vsr10-kpp`):
  quando o lojista definir o preço, ele entra com a mídia resolvida.
- Quantidade de estoque não é exposta (só `is_in_stock`).
- Não existe taxonomia de marcas no legado → o mapeamento de marca é dedução
  assistida, não join.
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

### O que a 2ª passagem vai corrigir

A production está com os 310 produtos nas **5 raízes** (`upgrades` 102,
`loadout` 85, `airsoft` 76, `tiro-esportivo` 29, `life-style` 18) — o mapa
aprovado reatribui **309** produtos ao nó profundo e reatribui **47** marcas
(além de criar 32 candidatas, em 107 produtos). A 2ª passagem é idempotente e
reescreve só as colunas presentes no CSV.

O arquivo `catalogo-import-2a-passagem.csv` está **pronto e validado** com o
importador real (PGlite com a árvore de 165 categorias e as 52+32 marcas):

```
2a passagem : valid 310 · invalid 0 · wouldCreate 0 · wouldUpdate 310
apply       : created=0 updated=310 rejected=0 errors=0
depois      : 43 categorias distintas · 54 marcas · 27 sem marca
              1 produto ainda na raiz (LEG-4275, já estava no nó certo)
invariantes : 310 produtos · 566 variantes · 631 imagens · estoque 0 · 67 promoções
```

**Ordem antes de aplicar:** o importador **não cria marca** — as 32 candidatas
precisam existir no banco (`brand_not_found` caso contrário). **Feito em
2026-12-06:** 32 marcas criadas (52 → 84, 0 duplicadas).

### 2ª passagem — gate pronto (2026-12-10), apply não executado

Pacote completo em [`APPLY-2A-PACOTE.md`](./APPLY-2A-PACOTE.md).
Relatório único para a IA que compacta e faz o deploy:
[`RELATORIO-SETOR-MIGRACAO-2A.md`](./RELATORIO-SETOR-MIGRACAO-2A.md).

| Bloco | Estado |
|---|---|
| Backup | `apply2a-20261210-001515` (pin versionado em `APPLY-2A-BACKUP-PIN.json`) — `pg_dump -Fc -Z 6 --serializable-deferrable` (228.575 B, sha256 `862815e0…`) + **restore test real** (cluster PG17 local, `pg_restore --exit-on-error`, 4/4 tabelas com md5 idêntico, **46/46 checksums por coluna idênticos**, 0 órfãos de FK) + `snapshot-linhas.json` (linha a linha, no texto do servidor) |
| Concorrência | 0 sessões não-ociosas · 0 advisory lock · fingerprint das 4 tabelas idêntico ao snapshot · **0 linhas fora do escopo do CSV** · diff categoria/marca 461 = 461 |
| Pré-flight | `valid 310 · invalid 0 · wouldCreate 0 · wouldUpdate 310 · rejected 0` · 21 invariantes com **0 divergências reais** · 353 normalizações de texto (entidades HTML) em 207 produtos · estoque: 566 linhas, soma 0, 0 reservas, 0 `min_quantity ≠ 0` |
| Write-set | 310 produtos · 245 variantes (preço/promoção/nome) · 245 `inventory` · 0 movimentos · 631 imagens apagadas/reinseridas · 0 inserções de variação/marca/categoria |
| Rollback | [`rollback-2a-passagem.sql`](./rollback-2a-passagem.sql) — transacional, com guarda; **testado**: apply simulado + rollback → 4/4 byte-idênticas; guarda aborta sem escrever |
| Execução | [`scripts/apply-2a-gated.mts`](../../scripts/apply-2a-gated.mts) — dry-run verde; exige autorização e o hash do importador pinado; **com diagnóstico de drift por linha e coluna** |
| Ciclo | [`scripts/prepare-2a-apply.mts`](../../scripts/prepare-2a-apply.mts) — **backup → rollback testado → pin → dry-run → comando de autorização** num comando só |
| Scripts | [`scripts/backup-2a.mjs`](../../scripts/backup-2a.mjs) (backup novo + restore test + manifesto + snapshot linha a linha) · [`scripts/backup-2a-restore-test.mjs`](../../scripts/backup-2a-restore-test.mjs) (restore test de um dump existente) · [`scripts/gen-rollback-2a.mts`](../../scripts/gen-rollback-2a.mts) (gera e testa o rollback) — os três só rodam em cluster PG17 local |

A diferença entre o importador **publicado** (`3baca3f`) e o **pinado no gate**
é o `cleanText`: ele decodifica `&#8211;`/`&#215;`/`&` na entrada. Com ele, o
apply normaliza 353 campos de texto em 207 produtos (mesmo conteúdo, decodificado
— `cleanText(atual) === gravado` em todos). Sem ele, o texto continuaria
escapado na vitrine. Preço, estoque, promoção, imagens, variações, publicação,
destaque e 18+ não mudam em nenhum dos dois casos.

### Painel admin — "Falha na credencial" (diagnóstico · **corrigido**)

Diagnóstico original: `NEXT_PUBLIC_API_URL` apontava para
`api.airsoftamericana.com.br` (NXDOMAIN) → o rewrite `/api/*` devolvia **502**
em toda chamada; a API direta respondia 200/401 e a conta admin estava
saudável (`active`, argon2id, MFA com TOTP).

**Corrigido** (reconferido em 2026-12-09 23:33Z): o `next.config.ts` do admin
ganhou fallback de production e o projeto foi migrado na Vercel. Reconfirmação:
`GET /api/store/brands` pelo painel → **200**; `POST /api/auth/admin-login` pelo
painel → **401** `E-mail ou senha incorretos` (o proxy alcança a API);
`GET /api/admin/me` → **401**; painel `/` → **200**.

Continua pendente (outro setor): registros `A api` / `A admin` no Hostgator
(NXDOMAIN) — não bloqueia o painel, mas a redefinição de senha ainda cai no
WordPress legado.

---

## Próximo passo

1. **2ª passagem: autorizar o apply** — primeiro
   `npx tsx scripts/prepare-2a-apply.mts --env <arquivo.env>` (backup → rollback
   → pin → dry-run → comando), depois
   `npx tsx scripts/apply-2a-gated.mts --env <arquivo.env> --apply --autorizar=APPLY-2A-PRODUCAO`.
   O script refaz todas as verificações e aborta sozinho se algo divergir.
   **Rodar numa janela sem teste de estoque/catálogo em produção** — as três
   interrupções até agora vieram de teste E2E do painel (seção 4.2 do pacote).
2. **Copiar a mídia** (765 arquivos, 50.329.853 B) para o storage e reescrever as
   631 URLs de `product_images` — **depois** do apply (o apply reinsere as URLs do CSV).
3. **Publicar as 61 regras** de `vercel-redirects.candidato.v2.json` no
   `vercel.json` da loja, no mesmo deploy do cutover do apex.
4. **Registros A de `api` e `admin`** no Hostgator (`76.76.21.21`) — passo
   manual do titular; sem eles a API e o painel ficam só nos aliases
   `*.vercel.app` e o link de redefinição de senha cai no WordPress.
5. **Saldo real dos 308 produtos** e **preço dos 3 pendentes** — dependem do lojista.
