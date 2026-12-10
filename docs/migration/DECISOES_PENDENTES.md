# Decisões pendentes — migração do catálogo legado

Data: **2026-12-06** · Base: extração pública do WooCommerce + leitura da
produção (banco e API) · **Nenhuma escrita em produção nesta rodada** · Nenhum
merge, push ou deploy.

> **Atualização de 2026-12-06 (tarde):** as decisões **A, B, D e F foram
> aprovadas** pelo titular; **C = opção A (Supabase Storage)**, bloqueada só
> pela credencial de serviço. A correção da busca (E) foi **publicada**:
> PR **#8** → merge `3baca3f` → run **47694820185** parado no portão de
> produção aguardando a aprovação do titular. Detalhes no fim do documento.

O catálogo real já está importado em produção (310 produtos, 2026-12-01). O que
falta não é importar — é **corrigir o que foi importado às cegas** e fechar as
decisões que a extração pública não responde.

| Lacuna | Estado em 2026-12-01 | Estado em 2026-12-06 |
|---|---|---|
| Variações | 321 de 389 extraídas | **389 extraídas** (as 68 restantes vieram da Store API, sem preço/estoque) |
| Categorias | 5 raízes (proposta genérica) | **mapa profundo das 53 categorias pronto** — 53/53 com destino em nó existente · **aprovado** |
| Marcas | 137 com match exato, 176 vazias | **287 com marca proposta** (131 já iguais, 47 a atualizar, 108 de marca nova em 32 candidatas), 27 sem evidência · **aprovado** |
| Redirects | 14 padrões não validados | **1.921 URLs validadas** contra o catálogo vivo → 3 defeitos medidos → **61 regras** · **aprovado** |
| Imagens | 628 URLs no apex legado | **628/628 vivas, 38,0 MB medidos** — todas no host que o cutover derruba |
| Dados comerciais | a confirmar | **e-mail extraído do rodapé** (`contato@airsoftamericana.com.br`) e já configurado no sistema novo |

---

## 1. Informações que você precisa fornecer

| # | Item | O que falta exatamente | Onde gravar (sem colar na conversa) |
|---|---|---|---|
| 1 | **Chave WooCommerce `wc/v3` read-only** | preço e estoque das **68 variações** de 2 produtos (`calca-combat-belica`, `bermuda-tatica-hunter-belica`). A matriz já está extraída; falta só o número | `%LOCALAPPDATA%\Temp\opencode\aaenv\wc-readonly.env` com `WC_URL=`, `WC_CONSUMER_KEY=`, `WC_CONSUMER_SECRET=` |
| 2 | **Saldo real de estoque** | os **308 produtos** entraram com `estoque=0` porque o legado só expõe "dentro/fora de estoque". Nenhum saldo foi inventado | planilha sua → eu gero a 2ª passagem do CSV com a coluna `estoque` preenchida |
| 3 | **Preço dos 3 produtos pendentes** | `rifle-airsoft-sa-c06-tan-specna-arms-usada`, `guia-de-mola-m28-vsr10-kpp`, `pistola-sr-1911-inox-src` — o legado extraiu `preco=0`, por isso ficaram fora da importação | mesma planilha (preço de tabela + preço promocional, se houver) |
| 4 | **Credencial do storage de mídia** | só se você escolher a opção **A** (Supabase Storage): o bucket **não existe** no projeto `psswdwsvybsqrflhpuqx` (consultado hoje: `storage.buckets` = vazio). Para criar o bucket e subir os 628 arquivos, a chave de serviço fica no ambiente local | `%LOCALAPPDATA%\Temp\opencode\aaenv\supabase-service.env` com `SUPABASE_URL=` e `SUPABASE_SERVICE_ROLE_KEY=` — **nunca** na conversa |
| 5 | **Confirmação dos dados comerciais** | os valores abaixo já estão gravados em `system_settings` (produção). Confirmar ou corrigir | resposta aqui (não há credencial envolvida) |
| 6 | **Registros DNS do Resend** | domínio `airsoftamericana.com.br` verificado no Resend (DKIM + SPF de envio). O `MAIL_FROM` já existe em produção; falta o DNS | painel Hostgator (passo manual do titular) |

### Dados comerciais já configurados (confirme ou corrija)

| Campo | Valor em produção | Legado |
|---|---|---|
| E-mail | `contato@airsoftamericana.com.br` | idem — extraído do rodapé (o WordPress mascara o e-mail em JavaScript) |
| Telefone | `(19) 98450-4992` · secundário `(19) 99150-4992` | `(19) 98450-4992` |
| Endereço | Rua Celinda Antônia Quaino Santa Rosa, 157 — Jardim Luciane, Americana/SP, CEP 13477-225 | idem |
| CNPJ | 27.019.653/0001-79 — Empresário Individual, Simples Nacional, desde 02/02/2017 | — (não aparece no site) |
| Instagram / WhatsApp | `airsoft_americana` · `5519984504992` | — |

---

## 2. Decisões que precisam da sua aprovação

### A. Mapa das 53 categorias → árvore nova (o item mais pesado)

O importador gravou tudo em **5 raízes** (`upgrades` 102, `loadout` 85,
`airsoft` 76, `tiro-esportivo` 29, `life-style` 18). O mapa consolidado leva
cada categoria legada ao **nó profundo que já existe** na árvore de 165 nós —
inclusive munição e proteção, que **já têm** nós próprios
(`tiro-esportivo/municao/esferas-de-aco-e-chumbinho`,
`airsoft/acessorios-para-airsoft/municoes-e-gas`,
`loadout/protecao/*`, `tiro-esportivo/equipamentos-de-defesa-pessoal/*`).

**53/53 destinos existem na árvore. Nenhuma categoria nova precisa ser criada.**

| Legado (produtos) | Destino novo | Legado (produtos) | Destino novo |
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

Efeito: **309 dos 310 produtos importados mudam de categoria** (1 já está no
nó certo). A reatribuição é idempotente — mesma coluna `category_slug` no CSV,
2ª passagem pelo importador.

**Aprovar** `legacy-categoria-mapping.consolidado.csv` (53 linhas) e
`categoria-reatribuicao-proposta.csv` (313 linhas, uma por produto)? Há 14
produtos com decisão linha a linha (mistura de categoria no legado, ex.:
"MOCHILAS E HIDRATAÇÃO" = 3 refis + 1 mochila; "PORTA CARREGADORES" = 2
Invictus + 2 de cinto) — a proposta já resolve, mas vale seu olho.

> **APROVADO em 2026-12-06** (titular): *"Aprovo as 53"*. O CSV da 2ª passagem
> já está montado e **validado com o importador real** — ver §3.

### B. Curadoria de marcas

O legado **não tem taxonomia de marca** (`brands: []` na Store API,
`/brand/<slug>` resolve para produto, não para arquivo). A marca foi deduzida
de nome, tags e descrições ("Marca: X", "Fabricante: X").

| Situação | Produtos | O que fazer |
|---|---|---|
| Marca já correta em produção | 131 | nada |
| Marca existente, valor diferente | 47 | reatribuir (ex.: `ARES KNIGHTS PRO` → `ares-amoeba`; `FLASH HIDER KWC GBB KPP` → `kpp-airsoft`) |
| Marca **nova** a criar | 108 | aprovar 32 candidatas (abaixo) |
| Sem evidência no legado | 27 | decidir: deixar sem marca ou marcar como "Airsoft Americana" |

Candidatas novas com maior peso: **Armadillo** (22), **SRC** (11), **KJW** (8),
**QGK** (6), **G&G Armament** (6), **Rossi** (5), **ICS** (5), **Baofeng** (5),
**FEASSO** (4), **SHS** (4), **Classic Army** (4), **NTK** (3), **Well** (3),
**Uvex** (2), **Target Airsoft** (2), **A&K** (2) e mais 15 de 1 produto
(lista completa — **32 candidatas** cobrindo os 108 produtos — em
`brand-candidatas-novas.csv`).

**Aprovar** as 32 candidatas e a reatribuição das 47 marcas existentes? Os 27
sem evidência ficam sem marca por padrão (nada inventado).

> **APROVADO em 2026-12-06** (titular): *"Aprovo 32 + 48"* — as 48 viraram 47
> depois de corrigido o vínculo do produto de slug grego (`LEG-197`), que já
> estava com a marca certa em produção: o total de **287** produtos com marca
> proposta (131 + 47 + 108) é o número conferido contra os artefatos.

### C. Estratégia de mídia — o ativo mais frágil

As **631 imagens** do catálogo vivo apontam para `airsoftamericana.com.br`
(`/wploja20/wp-content/uploads`). O cutover do apex **derruba todas elas**.
Medido hoje: **628/628 URLs respondem 200**, **38,0 MB** (39.892.165 B exatos,
`content-length` do HEAD em 628/628), 585 JPG · 38 PNG ·
5 JPEG, distribuídas em 16 pastas mensais (2020/02 a 2021/07).

| Opção | Como funciona | Custo | Risco |
|---|---|---|---|
| **A — Supabase Storage (recomendada)** | bucket público `produtos`, 628 arquivos, URLs reescritas | bucket não existe: você cria + chave de serviço local | entrega por CDN, banco não pesa |
| **B — Bytes no Postgres + rota da API** | igual ao padrão do sistema novo (`banner_images`), nova rota `/api/store/media/:id` | 1 migration + 1 rota | banco vai de 15 MB para ~45 MB; cada imagem passa pela função |
| **C — Manter o legado no ar** | uploads seguem no WordPress, em `midia.airsoftamericana.com.br` → `216.172.173.17` | nada | WordPress legado continua vivo; URL pública fora do padrão novo |

**A é a sua recomendação original** e a que eu executo se você criar o bucket e
gravar a chave de serviço no caminho indicado. Se preferir não dar chave de
serviço, **B** sai sem credencial nova — em troca de mais código.

> **ESCOLHIDA em 2026-12-06** (titular): **opção A — Supabase Storage**. O que
> falta é só a credencial: o bucket `produtos` **não existe** em
> `psswdwsvybsqrflhpuqx` (`storage.buckets` vazio) e a chave de serviço fica em
> `%LOCALAPPDATA%\Temp\opencode\aaenv\supabase-service.env`. Com o bucket
> criado, eu subo os 628 arquivos, reescrevo as 631 URLs de `product_images` e
> registro a reescrita no mesmo CSV da 2ª passagem.

### D. Remetente de e-mail

`MAIL_FROM` **já está** em produção: `Airsoft Americana <no-reply@airsoftamericana.com.br>`.
O e-mail público do rodapé é `contato@airsoftamericana.com.br`.

Recomendação: manter `no-reply@` (transacional não deve receber resposta) e
usar `contato@` como contato exibido. Se preferir que a resposta de
"redefinir senha" chegue na loja, trocamos para `contato@`.

> **APROVADO em 2026-12-06** (titular): *"Manter no-reply@"*. Nada a mudar em
> produção — `MAIL_FROM` já está com esse valor.

### E. Correção da busca — 1.243 URLs de tag caem em página vazia

O redirect legado `/produto-tag/<slug>` → `/busca?q=<slug>` entrega a consulta
**em formato de slug**. A tokenização da API cortava a query só por espaço, e
o banco grava as tags com espaço: `zarelho-sling-keymod` nunca casa com
`zarelho sling keymod`.

| Medição (1.537 URLs de `/produto-tag/` + 2 de `/tag/`) | Resultado |
|---|---|
| Já voltam resultado hoje | 288 (+1 em `/tag/`) |
| Voltam **só** com o separador virando espaço | **1.242** (+1 em `/tag/` ⇒ **1.243** no total) |
| Não voltam de jeito nenhum (normalização de borda: `μολων-λαβε`, `front-grip-90o`, `gear-set-ares-181`, `gg-predator`, `glock-com-marcacies`, `m24-ak`, `a-prova-dagua`) | 7 |

A correção é de **uma linha** na API (`searchTokens`): `-`, `_`, `/` e `.`
viram espaço antes da quebra em termos, e o AND entre termos continua valendo.

> **PUBLICADO em 2026-12-06** (autorização do titular: *"PR + merge +
> dispatch"*): PR **#8** → merge `3baca3f` (commit `8622974` preservado) ·
> `api-gates` verde no push **e** no PR (runs `47693853742` / `47693983573`) ·
> suíte da API **432 passed / 1 skipped** · `tsc --noEmit` limpo ·
> run de produção **47694820185** com os 3 previews em `success`, **parado no
> portão** `production` aguardando a aprovação do titular.
>
> **Prova contra o dado real de produção** (mesmo banco, duas versões do
> código, só SELECT): das 10 consultas em formato de slug testadas, o código
> antigo devolveu **0** em todas; o novo devolveu produto em **6**
> (`zarelho-sling-keymod` → 2 · `m4-mid-cap` → 6 · `bateria-li-po-11-1v` → 9 ·
> `ics-mars` → 1 · `municao-5-56` → 1 · `mira-551` → 1) e **nunca** devolveu
> menos. As 4 que seguem vazias são as de borda já documentadas.

Sem essa correção, 81% das páginas de tag do legado viram busca vazia no dia
do cutover.

### F. Redirects — o que os 14 padrões faziam de errado

As 1.921 URLs foram validadas contra o catálogo vivo:

| Defeito medido | Quantidade | Correção proposta |
|---|---|---|
| `?categoria=` recebia o **slug legado** (`pistolasagas`, `equipamentos`) — slug que não existe na árvore nova → catálogo vazio | 49 | 1 redirect explícito por URL, com o **slug profundo** (`pistolas-a-gas-gbb`) |
| Padrões de 2 e 3 segmentos não cobriam as URLs de 3–4 segmentos (`/categoria-produto/equipamentos/miras/red-dot/`) | 3 | idem (redirect explícito) |
| Produto com slug normalizado (grego) caía em 404 | 1 | redirect explícito para `pistola-airsoft-1911-aw-custom-ne2002-molon-labe` |
| Produtos sem preço (não importados) | 3 | sem redirect → 404 documentado, até o preço existir |
| `sem-categoria` ia para a categoria do único produto órfão | 1 | `/catalogo` sem filtro |

Resultado: `vercel-redirects.candidato.v2.json` com **61 regras** (49 de
categoria + 1 de produto + 11 genéricas) em vez de 14 — ainda pequeno para o
`vercel.json`, e cada URL de categoria cai na categoria certa, com os produtos
certos.

Na validação, **44** páginas de categoria aparecem como "catálogo vazio" — mas
o destino não é o defeito: os 44 nós recebem produto pela reatribuição
aprovada em A (43 nós destino com ≥1 produto, **0** ficariam vazios). Estão
vazios só porque a produção ainda tem os 310 produtos nas 5 raízes. A 2ª
passagem do importador resolve as 44 de uma vez.

### G. Gateway de pagamento

Continua em `sandbox` (`503 no_payment_gateway_enabled` no checkout).
Fora do escopo desta rodada: só entra com autorização financeira por escrito.

---

## 3. Ações técnicas

### Concluídas nesta rodada (leitura + artefatos, zero escrita em produção)

| Ação | Evidência |
|---|---|
| Extração das **68 variações** restantes via Store API pública (matriz completa, sem preço/estoque) | `legacy-woocommerce-variations-pendentes.csv` (68 linhas) |
| Mapa consolidado das **53 categorias** com destino profundo, validado contra os 165 nós de produção | `legacy-categoria-mapping.consolidado.csv` + `categoria-reatribuicao-proposta.csv` |
| Curadoria de marcas v3 (nome + tags + "Marca:/Fabricante:" na descrição) | `brand-proposal.csv` (313) + `brand-candidatas-novas.csv` (32) |
| Validação dos **14 padrões** contra as 1.921 URLs e o catálogo vivo | `redirect-validation.csv` + `redirect-validation-resumo.json` + `vercel-redirects.candidato.v2.json` |
| Conferência das **628 URLs de mídia** (HEAD com `content-length` + GET de revalidação) | `media-conferencia.csv` — 628/628 em 200, **38,0 MB** (39.892.165 B) |
| Extração do e-mail oficial do rodapé legado (mascarado por JavaScript) | `contato@airsoftamericana.com.br` — bate com `system_settings` |
| Conferência do ambiente de produção (env vars por nome, sem valores) | `RESEND_API_KEY` e `MAIL_FROM` presentes; `DATABASE_URL_RUNTIME` presente |
| Correção da tokenização de busca, **publicada** | PR #8 → merge `3baca3f` · run `47694820185` |

### Concluídas depois das suas aprovações (2026-12-06, tarde)

| Ação | Evidência |
|---|---|
| **Publicação da correção da busca** (PR #8 → merge `3baca3f` → dispatch) | `api-gates` verde no push e no PR · suíte da API **432 passed / 1 skipped** · `tsc --noEmit` limpo · run `47694820185` com 3 previews `success`, **parado no portão** `production` |
| **CSV da 2ª passagem** montado a partir do artefato auditado, mudando **só** `category_slug` e `brand_slug` (309 categorias · 107 marcas novas · 45 reatribuições · 131 iguais · 27 sem marca) | `catalogo-import-2a-passagem.csv` (310 linhas, 20 colunas) · invariantes conferidas: **0** alteração em preço, promoção, estoque, imagens, variações, descrição, tags, publicação, destaque, 18+ |
| **Validação da 2ª passagem com o IMPORTADOR REAL** (PGlite com a árvore de 165 categorias e as 52+32 marcas reais) | 1ª passagem (artefato auditado): `created=310` · 2ª passagem: `valid 310 · invalid 0 · wouldCreate 0 · wouldUpdate 310` → `created=0 updated=310 rejected=0 errors=0` · resultado: **43 categorias distintas**, **54 marcas**, **1 produto** ainda na raiz (`LEG-4275`, que já estava certo), invariantes preservadas (310 produtos · 566 variantes · 631 imagens · estoque 0 · 67 promoções) |
| **Defeito encontrado e corrigido no gerador de CSV** | o importador quebra a linha em `;` **e** `,`; o gerador novo não quoteava campo com vírgula → 99 linhas inválidas por deslocamento de coluna. Corrigido em todos os geradores (`/[",;\n]/`) e revalidado: **0 inválidas** |
| **Prova do fix contra o dado real de produção** (só SELECT) | código antigo → 0 resultados em 10 consultas de slug; código novo → produto em 6 (`zarelho-sling-keymod`→2, `m4-mid-cap`→6, `bateria-li-po-11-1v`→9, `ics-mars`→1, `municao-5-56`→1, `mira-551`→1); nunca menos |

### Concluídas depois das suas aprovações (2026-12-06, noite) — rodada read-only + criação das 32 marcas

| Ação | Evidência |
|---|---|
| **As 32 marcas criadas em produção** (autorização isolada do titular) | 1 `INSERT … ON CONFLICT (slug) DO NOTHING` · **32 inseridas · 0 ignoradas** · 52 → **84 marcas** · as 52 anteriores **0 alteradas** · 0 slugs duplicados · 0 nomes duplicados · produtos 310 / com marca 135 / usando as marcas novas **0** (apply não rodou) · `product_variants` 566 e `product_images` 631 inalterados · relatório `brands-inseridas-2026-12-06.csv` · evidência em `MARCAS-32-EXECUCAO.md` |
| **Defeito do script de marcas (achado na execução)** | o dry-run **imprimia** o SQL e nunca o executava → o statement `(name, slug, active)` sem valor para `active` explodiu na 1ª execução (`42601`, nada gravado); corrigido para `('Nome','slug',true)` e reexecutado |

| Ação | Evidência |
|---|---|
| **Pós-deploy da S-busca conferido em produção** | run `47694820185` `success` (6/6 jobs) · headSha `3baca3f25f84b9fd0233af91906ff57f9b7bbdf5` · 3 deployments `READY`/`production` com `meta.githubCommitSha` igual ao SHA · smoke 200 em `/healthz`, `/api/store/home`, `/api/store/products`, `/`, `/catalogo` e admin · **10 consultas: 2, 6, 0, 1, 0, 0, 1, 0, 1, 9 — idênticas à prova local, 0 regressões** · `api.airsoftamericana.com.br` segue NXDOMAIN (falta `A api` no Hostgator) |
| **2ª passagem auditada contra produção com o importador real** | `validateAndPreview` contra o banco real: `valid 203 · invalid 107 · wouldCreate 0 · wouldUpdate 203` — as 107 rejeições são `brand_not_found` das **32 candidatas**; o `confirmAndApply` aborta inteiro com `invalid > 0`, então **a 2ª passagem só pode rodar depois de criar as 32 marcas** |
| **Relatório de diferenças da 2ª passagem** | `2a-passagem-diferencas.csv` — 493 linhas (309 categorias + 152 marcas + 32 marcas a criar), com `aplicavel_agora` por linha |
| **Invariantes conferidas no *write-set* real do apply** | **0 divergências em 21 campos** (preço, promoção, estoque, imagens, variações, descrição, descrição técnica, tags, publicação, destaque, 18+, nome, slug, condição, estado de conservação, itens inclusos, garantia, nome da variante, `kind`/`alt`/`position` das imagens) · 321 variações no CSV, **0 seriam inseridas** · `reserved`/`min_quantity` preservados · 0 movimentos de estoque · `updated_at`/`published_at` reescritos (tempo) |
| **Escopo real de mídia corrigido** | a matriz `variacoes` do CSV referencia **137 arquivos** que nunca tinham sido conferidos → conferidos por HEAD: **137/137 em 200** · escopo final **765 arquivos / 50.329.853 B (48,0 MB), 765/765 vivos** |
| **Bucket `produtos` verificado** | projeto `psswdwsvybsqrflhpuqx` `ACTIVE_HEALTHY` · `GET /storage/v1/bucket` → **200 `[]`** (nenhum bucket no projeto) · `produtos` → **404 `NoSuchBucket`** · `supabase-service.env` **AUSENTE** |
| **Config do bucket e scripts gated prontos** | `bucket-produtos.config.json` (público, 904.192 B, `image/jpeg`+`image/png`, layout legado preservado) · `upload-media-produtos.mjs` e `rewrite-media-urls.mjs` com **dry-run validado** (0 colisões, 0 problemas, 631 URLs a reescrever) |
| **Regra de ordem da mídia** | o apply **apaga e reinsere** `product_images` com as URLs do CSV (ainda do legado) → **o rewrite tem que rodar DEPOIS do apply da 2ª passagem**, ou o CSV precisa ser regerado com as URLs novas |
| **Matriz das 68 variações reconferida** | Store API pública hoje: 36 + 32 variações com `variation_id`, `cor`, `tamanho` · `wc-ajax=get_variation` devolve **corpo vazio** (rota morta) · `data-product_variations` = `false` · `wc/v3` → **401** · `legacy-woocommerce-variations-reconciliacao.csv` com 68 linhas e as colunas de preço/estoque **vazias** (`pendente-wc-v3`) · em produção os 2 produtos têm **1 variante cada** (`LEG-8427`, `LEG-8326`, R$ 160,00, estoque 0) |

Detalhe completo: `docs/migration/ETAPAS-2-4-EVIDENCIAS.md`.

### Prontas, aguardando sua autorização

1. **2ª passagem do importador** em produção — o CSV está pronto e validado
   (`catalogo-import-2a-passagem.csv`). Falta **criar as 32 marcas novas** no
   banco (o importador não cria marca: `brand_not_found` se o slug não
   existir) e vem o estoque/preço que você fornecer.
2. **Cópia da mídia** e reescrita das 631 URLs de `product_images` — depende do
   bucket `produtos` + chave de serviço.
3. **Publicação do `vercel.json`** com as 61 regras no mesmo deploy do cutover.

### Bloqueadas por você

| # | Ação | Quem faz |
|---|---|---|
| 1 | Chave `wc/v3` read-only no arquivo local | você |
| 2 | Saldo de estoque dos 308 produtos | você |
| 3 | Preço dos 3 produtos pendentes | você |
| 4 | Bucket `produtos` no Supabase + chave de serviço local (**opção A escolhida**) | você |
| 5 | Registros `A api` / `A admin` → `76.76.21.21` no Hostgator | você |
| 6 | Registros DKIM/SPF de envio do Resend no Hostgator | você |
| 7 | Aprovação do portão `production` do run `47694820185` | você |
| 8 | Autorização de escrita da 2ª passagem em produção | você |
| 9 | Confirmação dos dados comerciais (e-mail, telefone, endereço, CNPJ, redes) | você |
| 10 | Correção do painel admin (env var + redeploy **ou** DNS `A api`/`A admin`) | você |

---

## 3.1 Rodada de 2026-12-10 — gate do apply da 2ª passagem

O apply **não** foi executado. O que existe agora é o pacote de evidências e o
gate pronto, em `docs/migration/APPLY-2A-PACOTE.md` (relatório único para a IA
que compacta: `docs/migration/RELATORIO-SETOR-MIGRACAO-2A.md`).

| Item | Estado |
|---|---|
| Backup validado | `apply2a-20261210-001515` (pin versionado em `APPLY-2A-BACKUP-PIN.json`) — dump `pg_dump -Fc -Z 6 --serializable-deferrable` (228.575 B, sha256 `862815e0…`) + **restore test real**: cluster PG17 local, `pg_restore --exit-on-error`, 4/4 tabelas com md5 idêntico ao snapshot, **46/46 checksums por coluna idênticos**, 0 órfãos de FK, + `snapshot-linhas.json` (linha a linha) |
| Concorrência | 0 sessões não-ociosas · 0 advisory lock · fingerprint das 4 tabelas idêntico ao snapshot · **0 linhas fora do escopo do CSV** · diff categoria/marca 461 = 461 (0 novas, 0 desaparecidas) |
| Pré-flight final | `valid 310 · invalid 0 · wouldCreate 0 · wouldUpdate 310 · rejected 0` · 21 invariantes com **0 divergências reais** · 353 normalizações de texto (entidades HTML decodificadas) em 207 produtos · estoque: 566 linhas, soma 0, 0 reservas, 0 `min_quantity ≠ 0` |
| Write-set | 310 produtos · 245 variantes com preço/promoção/nome · 245 `inventory` reescritos · 0 movimentos de estoque · 631 imagens apagadas/reinseridas · 0 variações/marcas/categorias inseridas |
| Rollback | `docs/migration/rollback-2a-passagem.sql` — gerado do snapshot, com guarda de formato; **testado**: apply simulado + rollback → 4/4 tabelas byte-idênticas; guarda aborta sem escrever quando o catálogo muda de formato |
| Script do apply | `scripts/apply-2a-gated.mts` — dry-run verde; exige `--apply --autorizar=APPLY-2A-PRODUCAO` e o hash do importador pinado; **com diagnóstico de drift por linha e coluna** |

### 3.1.1 Concorrência: três interrupções, uma causa

O gate abortou sozinho três vezes na madrugada de 09→10/12, sempre pela mesma
razão: **outra frente (auditoria/E2E do painel) mexeu em estoque e catálogo em
produção**.

| Hora (UTC) | Evento | Efeito no gate |
|---|---|---|
| 22:20Z / 22:38Z | `LEG-21057` entrada 0→2 + saída 2→0 (teste de auditoria) | `inventory.updated_at` novo → md5 divergente |
| 23:43Z | `LEG-10939` entrada 0→1 + saída 1→0, depois 0→2 + saída 2→0 (teste E2E) | idem |
| 00:53Z | **"PRODUTO TESTE AUDITORIA 847742"** criado (com imagem), depois despublicado | catálogo 310 → 311 → 310 |

O valor de estoque sempre voltou ao original; o `updated_at` é que ficou novo.
O abort é o comportamento exigido — o apply só pode rodar com o catálogo no
estado validado.

**O que mudou no gate por causa disso** (rodada 2026-12-10):

1. o backup passa a guardar **checksum por coluna** e o **snapshot linha a
   linha** (`snapshot-linhas.json`), e o restore test confere as colunas;
2. havendo drift, o gate aponta **tabela + coluna + linha**, com o valor
   antigo → novo, e lista `inventory_movements` e `audit_logs` das últimas 8 h;
3. nova trava **`sem-linhas-fora-do-escopo`**: linhas de produção fora do CSV
   abortam o apply;
4. **escopo do CSV corrigido** (SKU principal + SKUs de `variations` = 631),
   e totais pós-execução passaram a ser do escopo do CSV;
5. backup refeito (`…-001515`), rollback regenerado e re-testado, dry-run verde;
6. **o pin do backup saiu da constante e virou arquivo versionado**
   (`APPLY-2A-BACKUP-PIN.json`), e o **ciclo inteiro** virou um comando:
   `scripts/prepare-2a-apply.mts` (backup → rollback testado → pin → dry-run →
   comando de autorização). O gate também **rejeita backup com mais de
   120 min** — a idade do backup é a medida direta da janela de risco.

**Pendência operacional:** o apply tem de rodar numa janela sem teste de
estoque/catálogo em produção.

### Mudança do importador que entrou no caminho (comparada com o que está em produção)

O importador ganhou `cleanText` (decodifica `&#8211;`, `&#215;`, `&` na
entrada). O importador publicado em produção (`3baca3f`) não tem isso.

- **Sem `cleanText`:** o apply muda só 309 categorias + 152 marcas; o texto
  continua escapado na vitrine (`&#8211;`).
- **Com `cleanText` (versão pinada no gate):** o apply muda as mesmas 461
  linhas **e** normaliza 353 campos de texto em 207 produtos — o mesmo
  conteúdo, decodificado. Prova mecânica: `cleanText(valor_atual) === valor
  gravado` em todos os 353; divergências reais de conteúdo: **0**.

Nenhuma das duas versões altera preço, estoque, promoção, imagens, variações,
publicação, destaque ou 18+.

### Painel admin — "Falha na credencial" (diagnóstico · **corrigido**)

Diagnóstico original: `NEXT_PUBLIC_API_URL` apontava para
`api.airsoftamericana.com.br` (NXDOMAIN) → o rewrite `/api/*` devolvia **502**
em toda chamada; a API direta respondia 200/401 e a conta admin estava
saudável (`active`, argon2id, MFA com TOTP).

**Estado em 2026-12-09 23:33Z: corrigido por outra frente.** O
`next.config.ts` do admin ganhou fallback de production e o projeto foi
migrado na Vercel. Reconfirmação: `GET /api/store/brands` pelo painel → **200**
(mesmo corpo da API direta); `POST /api/auth/admin-login` pelo painel →
**401** `E-mail ou senha incorretos` (o proxy alcança a API); `GET /api/admin/me`
→ **401** `Não autenticado`; painel `/` → **200**.

Continua **pendente e fora do meu setor**: os registros `A api` / `A admin` no
Hostgator (NXDOMAIN). Não bloqueia o painel — o proxy usa o alias Vercel — mas
o link de redefinição de senha e os e-mails para `api.airsoftamericana.com.br`
continuam caindo no WordPress legado. Detalhe em `APPLY-2A-PACOTE.md` §8.

---

## 4. Arquivos desta rodada

| Arquivo | Linhas | Conteúdo |
|---|---|---|
| `legacy-categoria-mapping.consolidado.csv` | 53 | categoria legada → destino profundo + contagem direta/herdada + caminho na árvore |
| `categoria-reatribuicao-proposta.csv` | 313 | por produto: categoria atual, proposta, status e observação |
| `brand-proposal.csv` | 313 | marca atual × proposta, origem da evidência, confiança e status |
| `brand-candidatas-novas.csv` | 32 | candidatas a criar, com produtos e exemplos |
| `catalogo-import-2a-passagem.csv` | 310 | CSV da 2ª passagem: **só** `category_slug` e `brand_slug` mudam · checksum `57dc8d2a…` · validado no importador real |
| `redirect-validation.csv` | 1.921 | por URL: padrão, destino, status e divergência contra o inventário |
| `redirect-validation-resumo.json` | — | contagens por status/padrão + divergências |
| `vercel-redirects.candidato.v2.json` | 61 regras | `redirects` revisado para o `vercel.json` da loja |
| `media-conferencia.csv` | 628 | status HTTP, tamanho e content-type de cada arquivo de mídia |
| `APPLY-2A-PACOTE.md` | — | pacote do gate da 2ª passagem: ambiente, backup, concorrência, pré-flight, write-set, rollback, pós-execução, diagnóstico do painel |
| `RELATORIO-SETOR-MIGRACAO-2A.md` | — | **relatório único do setor** para a IA que compacta e faz o deploy |
| `APPLY-2A-PREFLIGHT.json` | — | saída bruta do pré-flight (invariantes, fingerprint, diff, estoque, write-set) |
| `APPLY-2A-ROLLBACK-EVIDENCIA.json` | — | teste do rollback: 4/4 byte-idênticas + guarda abortando |
| `APPLY-2A-EXECUCAO.json` | — | saída do script gated (dry-run agora; execução depois da autorização) |
| `rollback-2a-passagem.sql` | — | rollback transacional com guarda, gerado do snapshot validado |
| `scripts/apply-2a-gated.mts` | — | o gate: dry-run por padrão, apply só com `--apply --autorizar=APPLY-2A-PRODUCAO`; diagnóstico de drift por linha/coluna; pin do backup lido de arquivo versionado; rejeita backup com mais de 120 min |
| `scripts/prepare-2a-apply.mts` | — | ciclo completo: backup → rollback testado → pin → dry-run → comando de autorização |
| `APPLY-2A-BACKUP-PIN.json` | — | pin versionado do backup vigente (fonte de verdade do `backup_id` + sha256) |
| `scripts/backup-2a.mjs` | — | backup novo: dump consistente + restore test (4/4 + colunas) + manifesto + snapshot linha a linha |
| `scripts/backup-2a-restore-test.mjs` | — | restore test do backup (cluster PG17 local, md5 Snapshot × restaurado) |
| `scripts/gen-rollback-2a.mts` | — | gera o rollback a partir do snapshot e testa (4/4 + guarda) |
| `CHECKLIST_OPERACIONAL_LANCAMENTO.md` | — | ordem executiva do corte, com o gate de cada item |
| `../SETORES-MAPA-2026-12-10.md` | — | mapa de setores das 6 IAs e fronteiras de arquivos |
