# Contrato da API — fonte de verdade para API, loja e admin

Base: `http://localhost:4000` (dev). Todas as rotas em `/api`. Erros: `{ "error": { "code": string, "message": string, "details"?: any } }` com status 400/401/403/404/409/429. Sucesso: JSON direto ou `{ data: ... }`.

Auth: cookie `aa_session` (httpOnly) OU header `Authorization: Bearer <jwt>`. JWT carrega `{ sub, role, type: "access" }`. Papéis (7, fonte única `ROLES` em `apps/api/src/lib/rbac.ts`): `superadmin | gerente | estoque | atendimento | marketing | financeiro | somente-leitura`. Rotas `/api/admin/**` exigem papel; `somente-leitura` é somente leitura. (`admin|manager|operator|viewer` são apenas legados mapeados em `rbac.ts`.)

## Público / Loja
- `GET /api/store/home` → `{ banners[], sections[], departments[], brands[], featured[], news[], sale[], bestsellers[], preowned[], soldOut[], settings, totals{products} }` (payload de `buildHome` em `apps/api/src/services/homepage.ts`)
- `GET /api/store/products?category=&brand=&q=&sort=&page=&limit=` → paginado
- `GET /api/store/products/:slug` → produto + variants + images + relacionados
- `GET /api/store/categories` · `GET /api/store/brands`
- `POST /api/shipping/quote` `{ zip, items:[{variantId,quantity}] }` → `{ options:[{carrier,days,priceCents,free}] }`
- `GET /api/coupons/validate?code=&subtotalCents=` → `{ valid, discountCents, kind, message }`

## Carrinho (cookie `aa_cart`)
- `GET /api/cart` → `{ items[], subtotalCents, coupon? }`
- `POST /api/cart/items` `{ variantId, quantity }`
- `PATCH /api/cart/items/:variantId` `{ quantity }`
- `DELETE /api/cart/items/:variantId`
- `POST /api/cart/coupon` `{ code }` · `DELETE /api/cart/coupon`

## Auth cliente
- `POST /api/auth/register` · `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me`
- Cliente logado em `req.customer` (cookie `aa_customer`).
- **Sessão só no cookie** `aa_customer` (httpOnly, SameSite=Lax, Secure em produção, 7 dias).
  A resposta de login/cadastro devolve `{ customer }` — **nunca** devolve token, e o front
  não guarda token no `localStorage`.
- **Rate limit por rota:** login → 5 tentativas/min (bloqueio de 15 min); cadastro →
  3 tentativas/h (bloqueio de 24 h). Excedeu: `429` + header `retry-after` +
  `{ error: { code: "rate_limited", details: { retryAfterSeconds } } }`.
  Ajustável por `AUTH_LOGIN_MAX` / `AUTH_LOGIN_WINDOW_MS` / `AUTH_LOGIN_BLOCK_MS` /
  `AUTH_REGISTER_MAX` / `AUTH_REGISTER_WINDOW_MS` / `AUTH_REGISTER_BLOCK_MS`.
- Senhas com bcrypt, 12 rounds. Login e cadastro gravam log de auditoria
  (`auth.login`, `auth.login.failed`, `auth.register`, `auth.logout`) com e-mail mascarado.

## Checkout
- `POST /api/checkout` body do `checkoutSchema` (shared) + `deviceFingerprint?`
  → `{ orderNumber, status, payment: { method, provider, payload?, expiresAt?, status } }`
- Fluxo interno obrigatório: recalcular valores no servidor → validar estoque → `checkOrderVolume` → criar pedido (transação) → `reserveStock` → `assessRisk`/`saveAssessment` → transição de status conforme risco → `adapter.createPayment` → gravar `payments`.
- Risco médio → `aguardando_revisao_manual`; risco alto → `em_analise_antifraude` (ou recusa com justificativa quando ação=block).

## Pedidos (cliente)
- `GET /api/orders` (meus) · `GET /api/orders/:number` → itens, status, timeline, rastreio
- `GET /api/store/orders/track?number=&email=` — rastreio público; exige número + e-mail do pedido (mesma resposta 404 para pedido inexistente/e-mail errado), limite de 20 consultas/10 min por IP, devolve `order.statusLabel`, `shipment{carrier,trackingCode,trackingUrl,estimatedDelivery}` e `timeline[]{status,label,at,kind}` com rótulos comerciais.

## Webhooks
- `POST /api/webhooks/:provider` — RAW body obrigatório. Verificar assinatura (`verifyWebhookSignature`); insert idempotente em `payment_events` (unique provider+eventId) → se duplicado: 200 e ignora. Processar: pagamento aprovado → transição do pedido + payments.status=aprovado; chargeback → criar `chargebacks` com `respondBy` vindo do evento.
- `POST /api/webhooks/melhor-envio` — webhook da transportadora. Assinatura HMAC-SHA256 do corpo bruto no header `X-ME-Signature` (secret do aplicativo Melhor Envio); persiste idempotente em `shipping_webhook_events` (sha256 do corpo); aplica na etiqueta (`provider_order_id` = id da etiqueta), registra `shipping_events` e move `enviado → entregue` no pedido. Sem `MELHOR_ENVIO_WEBHOOK_SECRET`/`MELHOR_ENVIO_CLIENT_SECRET` configurado responde 503 (fail-closed). Detalhes em `docs/MELHOR-ENVIO.md`.

## Admin (`/api/admin/**`)
- **Dashboard:** `GET /api/admin/metrics?from=&to=` → faturamento, pedidos por status, ticket médio, chargebacks, recusados, estoque baixo (tudo por query no banco).
- **Produtos:** `GET/POST /api/admin/products`, `GET/PATCH/DELETE /api/admin/products/:id` (usa `productSchema`).
- **Estoque:** `GET /api/admin/inventory` (lista com físico/reservado/disponível), `POST /api/admin/inventory/movements` (`stockMovementSchema`, grava auditoria).
- **Pedidos:** `GET /api/admin/orders?status=&delivery=&q=&page=`, `GET /api/admin/orders/:id`, `POST /api/admin/orders/:id/transition` (`orderStatusSchema` → `transitionOrder`, 409 em transição inválida). `delivery=overdue` = enviado com prazo da etiqueta estourado; `delivery=problem` = enviado com evento de exceção — mesmos conjuntos dos cartões do painel.
- **Volume:** `GET /api/admin/volume-limits`, `PUT /api/admin/volume-limits` (`orderVolumeLimitsSchema`), `GET /api/admin/volume-usage` → `{ ordersToday, revenueTodayCents, limits }`.
- **Gateways:** `GET /api/admin/gateways` → lista adaptadores `{ provider, configured, enabled, isDefault, methods }`; `PUT /api/admin/gateways/:provider` (`gatewayConfigSchema`; credenciais cifradas, NUNCA retornadas); `POST /api/admin/gateways/:provider/test`.
- **Antifraude:** `GET /api/admin/fraud/rules` + `PATCH /:id` (peso/limiar/enabled); `GET /api/admin/fraud/assessments`, `POST /api/admin/fraud/assessments/:id/review` `{ level, reason }`; `GET/POST /api/admin/watchlist`, `DELETE /api/admin/watchlist/:id`.
- **Chargebacks:** `GET /api/admin/chargebacks?status=&due=7d`, `GET /api/admin/chargebacks/:id` (com evidências). `due=7d` = disputa em aberto com `respondBy` nos próximos 7 dias ou já vencido (mesmo filtro do cartão do painel); `PATCH /api/admin/chargebacks/:id` (`chargebackStatusSchema`), `POST /api/admin/chargebacks/:id/evidence`, `GET /api/admin/chargebacks/:id/export` → PDF com evidências.
- **Melhor Envio (etiqueta/expedição):** `POST /api/admin/orders/:id/melhor-envio/quote` (cotação, não muta), `POST /api/admin/orders/:id/melhor-envio/buy` (compra a etiqueta: recota no servidor → carrinho → checkout → generate; exige pedido em `pagamento_aprovado|separacao|preparando_envio`; recusa se já há expedição), `POST /api/admin/orders/:id/melhor-envio/sync` (consulta o rastreio e atualiza status/código/timeline; `delivered` move o pedido para `entregue`). Sem `MELHOR_ENVIO_TOKEN` → 503 rotulado. Detalhes em `docs/MELHOR-ENVIO.md`.
- **Clientes:** `GET /api/admin/customers?q=`, `GET /api/admin/customers/:id` (pedidos, pagamentos, ocorrências).
- **Cupons:** `GET/POST /api/admin/coupons`, `PATCH /api/admin/coupons/:id`.
- **Usuários:** `GET/POST /api/admin/users`, `PATCH /api/admin/users/:id` (papel/ativo/reset senha).
- **Relatórios:** `GET /api/admin/reports/overview?from=YYYY-MM-DD&to=YYYY-MM-DD` → vendas do período (bruto, descontos, frete, reembolsos, líquido, ticket, série diária no fuso `America/Sao_Paulo`, por meio de pagamento), produtos mais vendidos, estoque parado (90 dias sem venda), conteúdo incompleto do catálogo publicado e margem (apenas para papéis com acesso a custo: superadmin, gerente, financeiro; `margin: null` para os demais).
- **Auditoria:** `GET /api/admin/audit?entity=&entityId=&actorUserId=&actorLabel=&action=&from=&to=&cursor=&limit=` (paginação por cursor, devolve `nextCursor` e `total`).
- **Saúde:** `GET /api/admin/health` (autenticado) → `{ status }`.

## Health
- `GET /healthz` → `{ ok, db, version }` · `/metrics` → contadores Prometheus-formatted simples **só no runtime local**: exporter Prometheus em loopback (`127.0.0.1:<OTEL_PROMETHEUS_PORT>`, default 9090; `apps/api/src/opentelemetry.ts`), iniciado apenas pelo `cli.ts` local (`apps/api/src/cli.ts`) — **não** sobe no entry serverless/Vercel (`apps/api/index.ts`), que não importa o SDK OTEL.

## Convenções
- Datas ISO-8601 UTC. Dinheiro sempre em centavos (`*Cents`). Paginação `{ items, total, page, limit }`.
- Todo mutate admin grava `auditLogs`. Preço/desconto/frete NUNCA vêm do frontend como autoridade.
