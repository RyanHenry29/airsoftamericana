# Auditoria Fase A — Regras de E-commerce (CAT/EST/PRI/SEO)

- **Data:** 2026-12-10 · **Base:** `docs/REGRAS-ECOMMERCE.md` (versão do lojista, 10/12/2026)
- **Método:** evidência no código + banco local + Browser. Cada ID: veredito e onde provar.

## Veredito por regra

| Regra | Veredito | Evidência |
|---|---|---|
| CAT-01 Publicar exige ficha completa | **Parcial** | Schema/admin exigem nome, slug, categoria, variante com SKU/preço/peso/estoque na criação transacional (`routes/index.ts` FASE3-ATOMIC-PRODUCT). Peso/dimensões e foto são sinalizados pela readiness, não bloqueiam o `published` |
| CAT-02 Pronto para venda calculado | **Corrigido nesta rodada** | Existia `getProductReadiness` no shared (sinaliza no painel), mas a vitrine só filtrava `published`. Agora `listProducts` exige **variante ativa existente** — publicado sem variante não aparece mais na loja |
| CAT-03 Nomes sem entidades HTML | **Conforme** | Leitura decodifica em todas as views (`catalog.ts`, `homepage.ts`); importação limpa na entrada via `cleanText` (`db/text.ts` + `catalog-import.ts:479-484`). **Nesta rodada:** decode também na escrita do admin (create/update em `routes/index.ts`) |
| CAT-04 Imagens próprias, WebP, ≥1000px, alt automático | **Corrigido (upload)** | Armazenamento próprio no banco com mime real por sniff (JPEG/PNG/WebP, SVG fora) e alt automático no card. **Nesta rodada:** upload de foto de produto exige ≥1000px no lado maior (`image_too_small`). Conversão forçada p/ WebP não é feita no upload — a entrega é otimizada pelo `next/image` |
| CAT-12 18+ por produto herdado da categoria | **Corrigido (leitura)** | Herança na criação/troca de categoria já existia; checkout já somava produto∪categoria. **Nesta rodada:** listagem e PDP também exibem o 18+ efetivo (produto OU categoria). Prévia “antes de mudar” no admin segue como item de UI (P1) |
| EST-03 Esgotado sem “Comprar”, com “Avise-me” | **Conforme** | Card troca COMPRAR por AVISE-ME com captura de e-mail; PDP desabilita compra sem estoque; carrinho/checkout revalidam disponibilidade no servidor (testado no fluxo real) |
| EST-04 Alerta de estoque baixo | **Corrigido nesta rodada** | Critério já era `0 < disponível ≤ minQuantity` por variante, com lista no dashboard. Faltava excluir inativos: contagem e lista agora filtram **produto publicado + variante ativa** |
| PRI-06 Nada de teste em produção | **Conforme (local)** | Home local sem banners (nenhum “TESTE” ativo); produtos DEMO só existem no banco de dev via seed manual — seed não roda sozinho em deploy |
| SEO-01 Domínio + 301 das URLs antigas | **Corrigido nesta rodada** | Já havia `/produto/:slug` e institucionais WP. Adicionados: `/categoria-produto/:slug` e `/categoria-produto/:top/:slug` → catálogo filtrado, `/carrinho/` → `/cart`, `/finalizar-compra/` → `/checkout`, `/page/:n/` → catálogo paginado. Validados com curl (308 → destino 200) |

## Correções aplicadas (arquivos)

- `apps/api/src/services/catalog.ts` — CAT-02 (EXISTS variante ativa na listagem pública) e CAT-12 (18+ efetivo na listagem e na PDP).
- `apps/api/src/services/dashboard.ts` — EST-04 (alertas só de publicados/ativos).
- `apps/api/src/routes/admin.ts` — CAT-04 (foto de produto ≥1000px no upload).
- `apps/api/src/routes/index.ts` — CAT-03 (decode de nome/descrição na escrita do admin).
- `apps/store/next.config.ts` — SEO-01 (redirects dos padrões WooCommerce reais).

## Evidência de validação

- `tsc --noEmit`: api **0**, store **0**.
- Testes focados da API: catalog.search + catalog.n1 + dashboard + inventory-admin + storefront-brands.n1 = **27/27**.
- Suíte raiz: **123/123** (rodada final registrada na sessão).
- Runtime: PDP demo com **2 relacionados** (fallback da rodada anterior preservado), `ageRestricted=true` efetivo, redirects WP terminando em 200 nos destinos novos.

## Pendências honestas da Fase A

1. **CAT-01/02 completude total:** foto, descrição, peso/dimensões e regra de idade continuam sinalizados pela readiness no painel, mas só a variante ativa bloqueia a vitrine. Exigir todos na listagem esvaziaria o catálogo importado até a limpeza de dados — decisão de produto, não só de código.
2. **CAT-04 WebP:** o upload aceita JPEG/PNG/WebP (servidos otimizados), sem conversão obrigatória na entrada.
3. **CAT-12 prévia no admin:** o impacto de mudar a regra da categoria não tem tela de prévia (o backend não faz cascade destrutivo de propósito — a leitura efetiva produto∪categoria cobre badge e checkout).
4. **PRI-06 produção:** banners/produtos de teste só foram checados no banco local; repetir a checagem no banco de produção antes do lançamento.
