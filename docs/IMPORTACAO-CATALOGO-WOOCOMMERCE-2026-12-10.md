# Importação do catálogo WooCommerce — 2026-12-10

Fonte pública: Store API do site atual (`/wp-json/wc/store/v1/products` e `/categories`, somente leitura).
Processamento: `apps/api/src/cli/migrate-woocommerce-catalog.ts` (`npm run catalog:migrate-woo [-- --apply]`)
gerando o CSV do nosso importador e aplicando via `validateAndPreview`/`confirmAndApply` existentes.

## Resultado (banco LOCAL de desenvolvimento — produção intocada)

| Item | Valor |
|---|---|
| Produtos públicos baixados | **313** |
| Categorias WooCommerce | 53 (todas criadas localmente; +1 de triagem `geral`) |
| Prévia final | **313 válidos, 0 inválidos** |
| Aplicação local | **313 criados, 0 atualizados, 0 rejeitados** |
| CSV gerado | `docs/importacao/catalogo-woocommerce-2026-12-10.csv` |
| Em estoque segundo a API pública | 5 (308 fora de estoque — loja de usados, anúncios permanecem) |
| Condição (heurística de texto) | novo 281 · usado 12 · seminovo 20 |
| Produtos variáveis | 67 (ver limitações) |
| Sem imagem / sem categoria | 2 / 1 (o sem categoria foi para `geral`) |

## Limitações honestas desta passada

1. **Peso não existe na API pública** (wc/v3 exige autenticação). As variantes entraram com
   `weight_grams = 0`, então o gate CAT-02 **esconde os 313 da vitrine** até o peso ser
   preenchido — comportamento correto da regra, não defeito da importação. O importador agora
   aceita as colunas `peso_g`/`Weight` (teste verde): o caminho completo é o lojista exportar
   o CSV **autenticado** do wp-admin (Produtos → Exportar, que traz Weight, estoque real e
   SKUs reais) e reimportar — a atualização casa por SKU ou por slug; conferir duplicidade de
   variante quando o SKU real substituir o `WOO-<id>` gerado aqui.
2. **Imagens continuam no domínio antigo** (`wploja20/wp-content/uploads/...`) — CAT-04 exige
   re-hospedar no armazenamento próprio antes de ir ao ar.
3. **Estoque é binário na API pública** (em estoque = 1 un., fora = 0). Conferir saldo real.
4. **Variações**: o endpoint público de variações responde 404 nesta versão do Woo; os 67
   produtos variáveis entraram como simples pelo preço mínimo. Cores/medidas se cadastram
   depois no painel (CAT-06).
5. **Condição/garantia por heurística de texto** (nome/descrição) — conferir na prévia/admin.
6. **Hierarquia de categorias achatada** (53 categorias planas;parent do Woo ignorado nesta passada).
7. SKUs vazios na origem viraram `WOO-<id>`; um slug com grego URL-encoded foi normalizado.
   Redirects `/produto/:slug/` → `/:slug` já existiam (SEO-01).

## Como refazer/atualizar

```powershell
# API parada (lock do PGlite local)
$env:DATABASE_URL=""
npm run catalog:migrate-woo --workspace=@airsoft/api            # prévia
npm run catalog:migrate-woo --workspace=@airsoft/api -- --apply # aplica local
```

No ar (produção), o mesmo CSV pode ser importado pela tela de Importação do painel,
depois do rehost de imagens e com peso/estoque conferidos.

## Rehost executado (ambiente local, 2026-12-11)

`npm run catalog:rehost --workspace=@airsoft/api` (API parada): **628 URLs únicas baixadas
(38 MB), 632 registros atualizados, 0 falhas**. Arquivos em
`apps/store/public/produtos-migrados/<sha256(url)[0:20]>.<ext>` e `product_images.url`
apontando para `/produtos-migrados/...`. Verificado: imagem servida pela loja local (200).
Em produção, o mesmo script deve rodar apontando para o storage real (Supabase Storage)
ou os arquivos seguem versionados no `public/` — decisão na hora do deploy.

## Peso extraído das fichas (2026-12-11)

`npm run catalog:enrich-weights [-- --apply]`: **74 variantes** com peso explícito no texto
publicado ("Peso (g): 1950", "Peso: 665 Gramas"…) receberam `weight_grams` real; as demais
seguem sem peso (nenhum valor inventado). Com isso, a listagem pública local foi de 3 (só demos)
para **76 produtos** (73 migrados + 3 demo) e o `/feed.xml` acompanha (76 itens). Os 239 restantes
aguardam o export autenticado do wp-admin (coluna `Weight`) ou preenchimento no painel.

Rodada de padrões (2026-12-11): milhar pt-BR (`1.950`, `2,800 GRAMAS`), `Peso em gramas: <n>`,
`0,620g` (decimal tipo-kg) e itens pequenos (≥5g) com guardas anti-gatilho/“(cada)” —
**+31 pesos** (total 105; teste `enrich-weights.test.ts` 5/5). Listagem pública local: **107 produtos**.
