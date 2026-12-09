# ETAPAS 2–4 — registro de evidências (2026-12-06, noite)

Rodada **somente leitura** sobre a correção S-busca publicada e a preparação da
2ª passagem do catálogo. Nenhuma escrita no banco de produção, nenhuma marca
criada, nenhum `apply`, nenhuma migration, nenhuma alteração de DNS/env/config
da Vercel, nenhum deploy, nenhum gateway ativado. Nenhum segredo foi impresso,
registrado ou transmitido — só **nomes** de variáveis foram lidos.

Scripts desta rodada (fora do repo, em `%LOCALAPPDATA%\Temp\opencode\aaenv`):

| Script | Papel |
|---|---|
| `etapa2-auditoria-prod.mts` | roda o **importador real** (`validateAndPreview`) contra produção + confere o *write-set* campo a campo |
| `etapa3-midia-analise.mts` | mede a mídia em produção e prepara a config do bucket |
| `etapa3-midia-escopo.mts` | fecha o escopo de upload (coluna `imagens` + `variacoes` do CSV) |
| `etapa3-conferir-137.mjs` | HEAD nas 137 URLs que estavam fora da conferência |
| `etapa3-conserir-escopo.mjs` | consolida o escopo final e a config do bucket |
| `upload-media-produtos.mjs` | upload gated (`--execute`), **dry-run por padrão** |
| `rewrite-media-urls.mjs` | rewrite de `product_images.url`, gated (`--execute`) |
| `etapa4-wc-v3.mjs` | extração `wc/v3` read-only, gated (`--execute`) |
| `etapa4-recheck-public.mjs` | reconfere as 68 variações pelas rotas públicas |
| `etapa4-probe-wc.mjs` / `etapa4-probe2.mjs` | sondam onde o preço/estoque por variação vive |
| `etapa4-cruzar.mjs` | cruza legado × CSV × produção e gera a reconciliação |

---

## ETAPA 2 — 2ª passagem auditada contra produção

### 2.1 Integridade do artefato

| Item | Valor |
|---|---|
| Arquivo | `docs/migration/catalogo-import-2a-passagem.csv` |
| Bytes | 462.277 |
| `csvChecksum` (sha256 do conteúdo, o que o importador confere) | `57dc8d2adf676d3aa48de8776be2abb002ba04086269d55927348386aa4787d4` |
| Linhas de produto | **310** |
| Colunas | 20 (`sku, slug, nome, preco, preco_promocional, category_slug, brand_slug, condicao, estoque, publicado, destaque, descricao, descricao_tecnica, tags, estado_conservacao, itens_inclusos, garantia_dias, imagens, variacoes, exige_18plus`) |
| Slugs únicos / SKUs únicos | 310 / 310 |
| Marcas candidatas | **32** (`brand-candidatas-novas.csv`), cobrindo 108 produtos |

### 2.2 O importador real, contra produção (somente SELECT)

`validateAndPreview` do serviço em produção (`apps/api/src/services/catalog-import.ts`,
idêntico ao `origin/master` publicado — `git diff origin/master` vazio):

```
totalLines=311  valid=203  invalid=107  wouldCreate=0  wouldUpdate=203  rejected=107
warnings: (nenhum)
```

**107 linhas são rejeitadas por `brand_not_found`** — as 32 candidatas ainda não
existem no banco. O `confirmAndApply` aborta inteiro quando `preview.invalid > 0`
(`catalog-import.ts:647`): **a 2ª passagem não pode ser aplicada antes de criar
as 32 marcas.**

Distribuição das rejeições por marca:
`armadillo(22) · src(10) · kjw(8) · g-g-armament(6) · qgk(6) · baofeng(5) · ics(5) · rossi(5) · classic-army(4) · feasso(4) · shs(4) · well(3) · ntk(3) · a-k(2) · target-airsoft(2) · uvex(2) · action-army(1) · airsoft-americana(1) · bio-attack(1) · bolt(1) · bowman(1) · caa(1) · fidragon(1) · hfc(1) · leao(1) · precision-shot(1) · pro-win(1) · tango-down(1) · titan(1) · tryway(1) · z-tac(1) · zc-leopard(1)` — 32 marcas distintas.

### 2.3 Diferenças entre o estado atual e o pretendido

| Medida | Valor |
|---|---|
| Produtos do CSV ausentes em produção | **0** |
| Categorias: iguais / mudam | 1 / **309** |
| Marcas: iguais / mudam | 158 / **152** (44 reatribuições + 108 de marca nova) |
| Categorias de destino distintas | **43** — todas já existentes na árvore de 165 nós |
| Marcas a criar | **32** |

Relatório: `docs/migration/2a-passagem-diferencas.csv` — **493 linhas**
(309 de categoria + 152 de marca + 32 de criação de marca), com a coluna
`aplicavel_agora` marcando `nao (linha rejeitada: brand_not_found)` nas linhas
dependentes das candidatas.

### 2.4 Invariantes — o que o apply realmente escreve, campo a campo

O `confirmAndApply` foi lido linha a linha e o *write-set* real foi reproduzido
contra o estado atual de produção:

| Campo | Divergências | Observação |
|---|---|---|
| preço (`variant.price_cents`) | **0** | escrito sempre no caminho por SKU |
| promoção (`variant.promo_price_cents`) | **0** | coluna presente → escrito |
| estoque (`inventory.physical`) | **0** | valor idêntico; `reserved` e `min_quantity` preservados |
| imagens (`product_images.url`) | **0** | conjunto de URLs idêntico (re-inserção: `kind='image'`, `alt=nome`, `position` 0..n-1 — conferidos, 0 divergências) |
| variações | **0** | 321 variações no CSV, **0 seriam inseridas** (as 566 de produção cobrem todas) |
| descrição (`short_description`) | **0** | |
| descrição técnica (`description`) | **0** | |
| tags | **0** | |
| publicação (`published`) | **0** | |
| destaque (`featured`) | **0** | |
| 18+ (`age_restricted`) | **0** | |
| nome / slug / condição / estado de conservação / itens inclusos | **0** | |
| garantia (dias) | **0** | coluna presente **com valor vazio** → o importador só escreve quando o valor não é nulo; a garantia atual (30) fica |
| `variant.name` | **0** | o apply renomeia a variante com o nome do produto; já era assim em produção |
| **Total** | **0 divergências em 21 campos** | |

### 2.5 Efeitos colaterais do apply (mudam mesmo sem divergência de valor)

| Efeito | Medida |
|---|---|
| Caminho do apply | update-por-SKU **245** · update-por-slug (produto com matriz de variações, sem variante com o SKU pai) **65** |
| `inventory.physical` reescrito | 245 produtos (nos 65 com matriz, o estoque das variações **não** é tocado) |
| `products.updated_at` | reescrito em 310 |
| `products.published_at` | reescrito (agora) em 310 |
| `inventory_movements` | **0** — só nasce movimento se o saldo mudar, e não muda |
| `reserved` / `min_quantity` | preservados (sem coluna `estoque_minimo` no arquivo) |

### 2.6 Totais de produção (referência antes do apply)

`310 produtos · 566 variações · 631 imagens · 165 categorias · 52 marcas · estoque físico 0 · reservado 0 · 67 promoções · 310 publicados · 154 com 18+`

> **Estoque físico 0 em todo o catálogo.** A 2ª passagem não zera nada (o CSV
> traz `estoque=0` porque o saldo real nunca foi fornecido), mas **o catálogo
> está inteiro sem estoque** — nenhuma venda fecha até a planilha de saldo.

---

## ETAPA 3 — mídia

### 3.1 Projeto e bucket

| Item | Resultado |
|---|---|
| Projeto `psswdwsvybsqrflhpuqx` | existe · `ACTIVE_HEALTHY` · região `ca-central-1` |
| `GET /storage/v1/bucket` (chave publishable) | **200, `[]`** — o projeto **não tem nenhum bucket** |
| `GET /storage/v1/bucket/produtos` | **404 `NoSuchBucket`** |
| Amostra (`products`, `media`, `imagens`, `public`, `assets`, `fotos`) | todos 404 `NoSuchBucket` |
| `supabase-service.env` | **AUSENTE** (`%LOCALAPPDATA%\Temp\opencode\aaenv\supabase-service.env`) |

### 3.2 Escopo real de mídia (medido, não estimado)

| Fonte | URLs | Bytes | Estado |
|---|---|---|---|
| `product_images` em produção (631 linhas) | **628** distintas | — | todas dentro da conferência de 628 |
| coluna `imagens` do CSV da 2ª passagem | **628** | — | idêntico ao `product_images` |
| JSON `variacoes` do CSV (65 produtos, 321 variações) | **198** | — | 137 delas **fora** da conferência de 628 |
| **União a subir** | **765** | **50.329.853 B (48,0 MB)** | **765/765 respondem 200** |

A lacuna encontrada: **137 arquivos** referenciados só pela matriz de variações
nunca tinham sido conferidos. Conferidos agora por HEAD: **137/137 em 200**,
10,0 MB, `image/jpeg` 722 e `image/png` 43 no total.

### 3.3 Configuração preparada (não aplicada)

`docs/migration/bucket-produtos.config.json`:

```json
{
  "bucket": "produtos",
  "publico": true,
  "file_size_limit_bytes": 904192,
  "allowed_mime_types": ["image/jpeg", "image/png"],
  "layout": "/wploja20/wp-content/uploads/<ano>/<mes>/<arquivo>",
  "url_publica": "https://psswdwsvybsqrflhpuqx.supabase.co/storage/v1/object/public/produtos/<caminho>",
  "arquivos_previstos": 765,
  "bytes_previstos": 50329853
}
```

- **0 colisões de caminho** e **0 problemas de plano** no dry-run.
- `upload-media-produtos.mjs` → dry-run validado; com `--execute` cria o bucket
  público, sobe os 765 arquivos e confere `content-length` de cada objeto.
- `rewrite-media-urls.mjs` → dry-run validado: **631 linhas** para reescrever,
  **0 sem mapeamento**; com `--execute` faz o pre-check (HEAD 200 em cada URL
  nova), o `UPDATE` em transação única e o pós-check (0 URLs do legado restantes).
- Plano de rollback: apagar o bucket remove os 765 objetos; `product_images` só
  é reescrito depois do 100% do upload conferido.

### 3.4 Regra de ordem (achado desta rodada)

> A coluna `imagens` do CSV da 2ª passagem ainda contém as URLs **do legado**.
> O apply **apaga** e reinsere `product_images` com o que está no CSV. Logo,
> **o rewrite das URLs tem que rodar DEPOIS do apply da 2ª passagem** — ou o CSV
> precisa ser regerado com as URLs novas antes do apply. Reverso, o catálogo
> volta a apontar para o host que o cutover derruba.

---

## ETAPA 4 — variações WooCommerce

### 4.1 Credencial

`%LOCALAPPDATA%\Temp\opencode\aaenv/wc-readonly.env` → **AUSENTE** (nenhuma
variável). `GET /wp-json/wc/v3/products/8427/variations` → **401**
`woocommerce_rest_cannot_view` ("Sem permissão para listar recursos"). A extração
`wc/v3` **não pode** ser executada sem a chave. O script `etapa4-wc-v3.mjs`
está pronto e roda em dry-run: 4 GET (2 pais + 2 listas de variações), nenhum
POST/PUT/DELETE, com a chave lida do arquivo local.

### 4.2 O que as rotas públicas entregam hoje (medido)

| Rota | Resposta |
|---|---|
| `GET /wp-json/wc/store/v1/products/8427` | 200 — matriz de 36 variações **com atributos**, `prices.price=16000`, `price_range=16000..18000`, `is_in_stock=false` |
| `GET /wp-json/wc/store/v1/products/8326` | 200 — matriz de 32 variações, `prices.price=16000`, sem faixa exposta, `is_in_stock=false` |
| `GET /?wc-ajax=get_variation&product_id=…&variation_id=…` | 200 **corpo vazio** — o roteamento `wc-ajax` está morto no legado (inclusive `reset_variations` volta vazio) |
| `data-product_variations` no HTML | **`false`** — o tema não renderiza a matriz |
| HTML da página | sem `stock_quantity`, sem `manage_stock`, sem preço por variação |

### 4.3 Matriz reconferida e reconciliação

`docs/migration/legacy-woocommerce-variations-reconciliacao.csv` — **68 linhas**,
com `variation_id`, `cor`, `tamanho` e `atributos` (JSON) verificados hoje, e as
colunas de preço/estoque **vazias** (`status=pendente-wc-v3`):

| Produto | Variações | Cores × tamanhos |
|---|---|---|
| `calca-combat-belica` (parent 8427) | 36 | marpat, multicam, multicam-black, multican-tropic-2 × 38, 40, 42, 44, 45, 46, 48, 50, 52 |
| `bermuda-tatica-hunter-belica` (parent 8326) | 32 | multicam, multicam-black, preto, tan × 38, 40, 42, 44, 46, 48, 50, 52 |

### 4.4 Estado em produção desses 2 produtos

| Produto | Variante em produção | Preço | Estoque |
|---|---|---|---|
| `calca-combat-belica` | `LEG-8427` | 16.000 | 0 |
| `bermuda-tatica-hunter-belica` | `LEG-8326` | 16.000 | 0 |

As 68 variações **não** existem em `product_variants`: os 2 produtos entraram
como produto plano, com 1 variante cada. A matriz do CSV da 2ª passagem também
não as carrega (`variacoes_no_csv=0` para os dois) — elas são uma **3ª passagem**,
a ser montada quando a chave `wc/v3` chegar (com preço e estoque por variação).

---

## Conclusão da rodada

| Etapa | Estado |
|---|---|
| ETAPA 1 — pós-deploy da S-busca | **aprovada** (run `47694820185` success, 6/6 jobs, SHA `3baca3f…`, 3 deployments READY, smoke 200, 10 consultas sem regressão) |
| ETAPA 2 — 2ª passagem | **aprovada como artefato, bloqueada como execução** — 0 divergências em 21 campos; 107 linhas rejeitadas até as 32 marcas existirem |
| ETAPA 3 — mídia | **configurada e pronta**, bloqueada pela chave de serviço e pela autorização de criação/upload |
| ETAPA 4 — variações | **matriz reconferida (68)**, bloqueada pela chave `wc/v3` para preço/estoque |
| ETAPA 5 — relatório | entregue neste ciclo |

**Nenhuma escrita foi feita em produção nesta rodada.**
