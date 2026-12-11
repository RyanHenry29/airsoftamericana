# Auditoria Fase D — Regras de E-commerce (avaliações · abandono · SEO · relatórios)

- **Data:** 2026-12-10 · **Base:** `docs/REGRAS-ECOMMERCE.md` + auditorias das Fases A–C
- **Método:** evidência no código/banco + testes focados + Browser/curl nos fluxos.

## Veredito por regra

| Regra | Veredito | Evidência |
|---|---|---|
| PDP-04 Avaliações só de quem comprou, com moderação | **Implementado nesta rodada** | Tabela `product_reviews` (migration 042) nasce `pendente`; criação exige pedido **entregue** contendo o produto (403 para não-comprador, 409 para duplicada — 1 por cliente/produto); moderação aprova/rejeita no admin (`/reviews`, RBAC de produtos + auditoria); PDP exibe média/contagem e lista só aprovadas com primeiro nome do cliente. Testes: `reviews.test.ts` (3 casos) verdes |
| PDP-07 Schema.org completo | **Corrigido nesta rodada** | Product JSON-LD ganhou `aggregateRating` quando há avaliações aprovadas; **BreadcrumbList** adicionado à PDP; **LocalBusiness** (Store) no layout a partir do endereço dos settings |
| PDP-08 Perguntas e respostas (P2) | **Não implementado (P2)** | Sem perguntas públicas hoje — backlog conforme a prioridade do documento |
| CAR-06 Carrinho abandonado 1h/24h com consentimento | **Implementado nesta rodada** | Job `abandoned-cart` a cada 15 min: carrinhos de conta **com newsletter ativa (consentimento)**, parados ≥1h (fallback ≥24h), sem pedido posterior; claim atômico por carimbo (`reminder_1h_at/24h_at`, migration 043) impede reenvio entre instâncias; sem chave de e-mail nada carimba. Testes: `abandoned-cart.test.ts` (4 casos) verdes |
| SEO-02 Sitemap/robots + title/description únicos | **Conforme** | Sitemap dinâmico (produtos/categorias/marcas/posts + estáticos — agora também `/faq`, `/trocas`, `/como-comprar`, `/trabalhe-conosco`); PDP/categorias com metadata própria (canonical, OG, keywords das tags reais) |
| SEO-03 Dados estruturados | **Corrigido nesta rodada** | Product+BreadcrumbList na PDP, Organization já existia, LocalBusiness/Store novo no layout |
| SEO-04 OG por produto (imagem e preço) | **Corrigido nesta rodada** | OG já tinha imagem/título/descrição; adicionados `product:price:amount/currency` via `otherProperties` (o `type: "product"` não é aceito pelo tipo do Next 16 — mantido `website` com as metas de preço) |
| SEO-05 Feed Google Merchant Center | **Pendente de negócio** | Exige conta Merchant + verificação da política do Google para armas/réplicas — não implementado (decisão/acesso do lojista) |
| SEO-06 Analytics/pixels só com consentimento + eventos | **Implementado nesta rodada (primeira parte)** | `trackEvent` consentido (localStorage `accepted`) para `dataLayer`, sem provedor externo: `view_product` (PDP), `add_to_cart`, `begin_checkout`, `purchase` e Core Web Vitals via `useReportWebVitals`. Nenhum script de terceiro carregado sem aceite |
| SEO-07 E-mail marketing segmentado (P2) | **Parcial** | Avisos de reposição (produto esgotado) e newsletter já existiam; segmentação é P2 |
| SEO-08 Google Meu Negócio (P2) | **Pendente externo** | Perfil é da conta do lojista; o LocalBusiness JSON-LD (SEO-03) é o lado técnico já entregue |
| SEO-09 Carrinho/checkout/conta fora do índice + 404 útil | **Conforme** | Carrinho/checkout/conta/busca com `noindex` próprio (robots.txt só bloqueia `/admin` e `/api/` de propósito, documentado no código); 404 de produto com status real |
| ADM-03 Relatórios | **Conforme (núcleo)** | Dashboard/relatórios já trazem vendas por período, mais vendidos (soma de itens de pedidos válidos), estoque baixo/esgotado/sem foto/sem descrição/sem peso e margem; carrinho abandonado passa a ter dado próprio (carimbos 1h/24h) para relatório futuro |
| CON-06 Blog/guias para busca (P2) | **Conforme (base)** | Blog com posts do banco (sitemap inclui), guias estáticos com metadata própria e entrada no menu |
| UX-02 Core Web Vitals | **Parcial (instrumentado)** | Web Vitals reportam ao `dataLayer` consentido; medição de campo/laboratório em produção (PageSpeed) depende do deploy — dev local não é representativo |
| OBS-01/02/03/04 Monitoramento | **Fora desta rodada** | Sem Sentry/uptime configurados no repo (decisão de serviço/conta); logs estruturados já existiam. Backlog explícito, não fingido |

## Correções aplicadas (arquivos)

- `apps/api/src/db/schema.ts` + `migrate.ts` — `product_reviews` + carimbos de lembrete do carrinho (migrations **042/043**; a 041 era de trabalho paralelo de NF-e, respeitada).
- `apps/api/src/services/reviews.ts` + `abandoned-cart.ts` — serviços novos.
- `apps/api/src/routes/index.ts` — GET/POST reviews públicas (POST exige login + compra entregue); `routes/admin.ts` — fila e moderação com auditoria.
- `apps/api/index.ts` — job de abandonados no boot (15 min, `unref`).
- `apps/api/src/services/customer-notifications.ts` — remetente aceita `linkLine` (carrinho usa o link do carrinho; demais mantêm o de rastreamento).
- `packages/shared/src/schemas.ts` — `reviewSchema`/`ReviewInput` (pacote reconstruído).
- `apps/store/src/app/lib/analytics.ts` + `components/WebVitals.tsx` — eventos consentidos e CWV.
- `apps/store/src/app/[slug]/page.tsx` + `ReviewForm.tsx` + `css/pdp.css` — seção de avaliações, aggregateRating, BreadcrumbList e OG de preço.
- `apps/store/src/app/layout.tsx` — LocalBusiness JSON-LD + WebVitals.
- `apps/store/src/app/[slug]/AddToCart.tsx` + `checkout/CheckoutForm.tsx` — eventos `view_product`, `add_to_cart`, `begin_checkout`, `purchase`.
- `apps/admin/src/app/(panel)/reviews/page.tsx` + `AdminNav.tsx` — tela de moderação (padrão das telas existentes).

## Incidentes de ambiente no caminho

- Migrations 042/043 aplicadas ao banco local (`db:migrate`: 3 aplicadas contando a 041 paralela) — sem isso as rotas novas respondiam 500 por relação inexistente, o que os testes pegaram antes do Browser.
- Admin dev estava no Turbopack antigo travado em loop (mesmo sintoma da loja): reiniciado já com o script `--webpack` da correção anterior; responde 307 para a tela de login em `/reviews` (gate correto sem sessão).

## Evidência de validação

- `tsc --noEmit`: store **0**, admin **0**; nos arquivos desta rodada na API, **zero erros** (a suíte completa da API está temporariamente vermelha por arquivos de sessão paralela — `opentelemetry.ts` sem dependências instaladas e `pagbank-adapter.ts`/`gateway-config-schema.ts` em WIP; nenhum deles foi tocado aqui).
- API focada: reviews + abandonado + quote + checkout + notifications = **28/28** (com os 7 testes novos).
- Suíte raiz: **123/123**, zero type errors.
- Runtime: `GET .../demo-produto-c/reviews` → 200 vazio; POST anônimo → **401**; HTML da PDP com formulário de avaliação e BreadcrumbList; admin `/reviews` respondendo pelo gate.

## Pendências honestas da Fase D

1. **SEO-05/08:** Merchant Center e perfil Google dependem de contas do lojista.
2. **PDP-08 / SEO-07:** P&R públicas e marketing segmentado seguem P2.
3. **UX-02:** metas de CWV só se medem em produção; a instrumentação existe, a nota de campo virá do PageSpeed pós-deploy.
4. **OBS:** Sentry/uptime/alerta de webhook são escolhas de serviço do lojista — backlog explícito.
5. **Checkout guest→conta:** quem compra como visitante e depois se cadastra com o mesmo e-mail não herda o pedido automaticamente (acompanhamento segue por número+e-mail no rastreio).
