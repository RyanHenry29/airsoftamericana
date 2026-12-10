# Relatório — Setor Logística/Expedição (Melhor Envio) até 2026-12-10

**Para:** a IA que assumir daqui — decidir **deploy** ou **melhorar mais**.
**Autor:** SMITH (frente 4 do mapa de setores).
**Branch:** `docs/backlog-auditoria-2026-12-09` · **Commits desta frente:** `1b18013` (feat) e `98042a8` (docs), mais `88d782d` (frente Admin Mobile, commitada na sessão anterior).

---

## 1. O que foi entregue (estado verificado, não intenção)

| Peça | Arquivo(s) | Estado |
|---|---|---|
| Cliente da API Melhor Envio (cotação, carrinho, checkout, gerar etiqueta, tracking) | `apps/api/src/services/shipping/melhor-envio.ts` | pronto, testado com fetch mockado |
| Aplicação do webhook (idempotente, transacional) | `apps/api/src/services/shipping/melhor-envio-webhook.ts` | pronto, testado |
| Rota `POST /api/webhooks/melhor-envio` | `apps/api/src/routes/webhooks.ts` | pronto, testado |
| Rotas admin: cotação / compra / sync por pedido | `apps/api/src/routes/melhor-envio-admin.ts` | pronto, testado com API mockada |
| Varredor `syncMelhorEnvioInTransit` (webhook perdido) — roda no boot e a cada 15 min (mesmo agendamento da manutenção de pagamentos, em `apps/api/index.ts`) | `apps/api/src/services/shipping/melhor-envio-sync.ts` | pronto, testado |
| Persistência: `shipments` (+6 colunas) e `shipping_webhook_events` (idempotência) | `apps/api/src/db/schema.ts`, `migrate.ts` (passo `036_shipping_provider`) | pronto; migração **posicionada antes do passo 029** (ver §4.1) |
| Labels pt-BR na timeline | `packages/shared/src/domain.ts` (`SHIPMENT_EVENT_LABELS`) | pronto |
| `X-ME-Signature`: HMAC-SHA256 base64|hex, tempo constante; sem `MELHOR_ENVIO_WEBHOOK_SECRET`/`CLIENT_SECRET` → **503 fail-closed** | — | verificado |
| JSON malformado no body → **400** (antes caía em 500) | `apps/api/index.ts` (parser cru etiqueta `statusCode: 400`) | verificado |
| Doc operacional | `docs/MELHOR-ENVIO.md` | pronto |

**Comportamento central:** `order.delivered` move o pedido `enviado → entregue` pelo **mesmo** caminho transacional do painel (`transitionOrderInTx`), com alerta ao cliente no outbox (`order.entregue`). Pedido fora de `enviado` não é forçado — o evento fica na timeline. Etiqueta desconhecida fica **pendente** (`shipment_not_found`), nunca descartada. `order.posted` **não** baixa estoque (decisão pendente do lojista, ver §5).

## 2. Evidência (comandos e resultados reais)

```bash
# Typecheck — limpo nos 4 pacotes
npx tsc --noEmit -p packages/shared/tsconfig.json   # exit 0
npx tsc --noEmit -p apps/api/tsconfig.json          # exit 0
npx tsc --noEmit -p apps/admin/tsconfig.json        # exit 0
npx tsc --noEmit -p apps/store/tsconfig.json        # exit 0

# Testes
npx vitest run --root apps/api        # 626 passed, 1 skipped (pré-existente)
npx vitest run --root packages/shared # 32 passed
```

Nota de ambiente: a suíte da API compartilha um PGlite; rode com `AA_TEST_PGLITE_DIR=<dir-exclusivo>` (o default `apps/api/data-test` conflita com qualquer processo vivo — `.pglite.lock`).

## 3. O que NÃO foi feito (honesto)

- **Nenhuma chamada real à API do Melhor Envio.** Não existe token (sandbox ou prod). Parsing, assinatura e idempotência estão testados contra o **contrato documentado** do provedor e mocks — não contra resposta viva. Sandbox exige cadastro + token do lojista (saldo fictício de R$ 10.000).
- **Botão "Comprar etiqueta" no admin não existe** (a API está pronta; a UI é da frente 2).
- **Cancelamento de etiqueta** não tem rota dedicada — usar o painel do Melhor Envio; o webhook registra `order.cancelled` na timeline.
- **`order.posted` não muda status do pedido** nem baixa estoque (ver §5).
- Êxito de compra de etiqueta real depende de saldo na carteira Melhor Envio.

## 4. Riscos e armadilhas para quem for mexer/deployar

### 4.1 Migração 036 — ordem importa
O passo 029 (`sync_schema_columns`) varre **todas** as tabelas do schema Drizzle e faz `ALTER TABLE … ADD COLUMN IF NOT EXISTS`. Se `shipping_webhook_events` não existir quando 029 roda, **a migração quebra em banco novo**. Por isso o passo `036_shipping_provider` está posicionado **antes** de 029 no array (alterar a posição ou renomear quebra nada: a identidade do passo é o NOME, não a posição). Num banco já migrado até ≤035, o boot aplica 036 normalmente. **Não edite o conteúdo de passos antigos** — o ledger recusa boot se checksum mudar (ver `db/migration-ledger.ts`). Nenhum step antigo foi tocado; `sync-columns.ts` ficou intocado de propósito (mudá-lo exigiria bump de `SYNC_SCHEMA_COLUMNS_REVISION` e realinhamento de ledger — não valia o risco).

### 4.2 Árvore de trabalho suja = outras frentes, não você
No momento deste relatório há arquivos não commitados de outras frentes (`apps/store/**`, `apps/admin/**` incl. `gateways/*` e `(panel)/inventory` e `(panel)/products`, `docs/migration/*`, `docs/API.md`, `docs/AUDITORIA.md`, `docs/CHECKLIST_OPERACIONAL_LANCAMENTO.md`, `docs/SETORES*.md`). **Não commite, não stash, não reformate nada disso.** O deploy deve sair de `git archive HEAD` / clone limpo / branch de release — nunca desta árvore suja.

Um arquivo é meu e **não está commitado de propósito**: `apps/admin/src/app/(panel)/orders/[id]/page.tsx` (adiciona os labels novos de evento de expedição no detalhe do pedido do painel). É território da frente 2 — entregar a ela ou perder.

### 4.3 Comportamento mudado no runtime
- JSON malformado em qualquer rota → agora **400** (`invalid_json`), antes caía em 500 genérico.
- `/api/webhooks/melhor-envio` e `/api/admin/orders/:id/melhor-envio/*` respondem **503** sem `MELHOR_ENVIO_*` configurado — deploy sem token é seguro (integração inerte), não é bug.
- `apps/api/index.ts` também agenda o `syncMelhorEnvioInTransit` (boot + 15 min, junto à manutenção de pagamentos).

### 4.4 Decada de segurança do webhook
Verificação em tempo constante, sem secret → 503 (fail-closed). Payload válido mas etiqueta desconhecida fica **parked** (`shipment_not_found`), nunca descartado — aparece para reconciliação manual.

## 5. Decisões que são do lojista, não técnicas

1. **`order.posted` → baixar estoque automaticamente?** Hoje: não (webhook só registra na timeline; baixa acontece no "Enviado" manual do painel). Alternativa: `separacao|preparando_envio → enviado` no postado (baixa no scan do correio). Mudar = alterar `melhor-envio-webhook.ts` + teste correspondente.
2. **Ativar a integração?** Ordem sugerida: (a) criar app sandbox no Melhor Envio, (b) preencher `MELHOR_ENVIO_*` no ambiente, (c) rodar `POST …/melhor-envio/quote` num pedido real de teste, (d) comprar 1 etiqueta de teste, (e) configurar webhook no painel do provedor → observar `shipping_webhook_events`, (f) só depois cogitar produção.
3. **UI do admin** para comprar etiqueta (frente 2).

## 6. Checklist de deploy (se for deployar)

1. Fonte limpa: `git archive HEAD | tar -x -C <dir-vazio>` ou clone/branch de release — **nunca** `apps/store`/`apps/admin` sujos desta árvore.
2. Env: **não** definir `MELHOR_ENVIO_*` ainda (fica inerte) ou definir sandbox completo (ver `docs/MELHOR-ENVIO.md`). Nunca logar o token.
3. Boot: o processo roda `migrate` no start — conferir no log as linhas de `036_shipping_provider` aplicada e ledger íntegro. Backup prévio do banco.
4. Pós-deploy: `GET /api/health` (ou equivalente) 200; `POST /api/webhooks/melhor-envio` sem header → 401; sem secret configurado → 503.
5. Rollback: o código é aditivo; `036` só ADOICIONA tabela/colunas. Reverter = redeploy da revisão anterior (a tabela fica órfã, inofensiva). **Não** rodar DROP em produção para "limpar".

## 7. Se for melhorar em vez de deployar

Ordem de maior valor:
1. UI do admin: botão "Comprar etiqueta" na tela do pedido (consome as rotas prontas; front 2/dono do painel).
2. Decisão §5.1 → implementar baixa automática no postado, se aprovado.
3. Rota de cancelamento de etiqueta (`POST /shipment/cancel` no provedor) + transição `cancelado`.
4. WhatsApp de saída (hoje só outbox + e-mail) após decisão de custo.
5. Cobertura e2e Playwright do fluxo cotação→compra com API mockada.

## 8. Fora de escopo / proibido mexer

- Frentes: storefront, admin (exceto o `.page.tsx` citado na §4.2), migração 2A (`docs/migration/*`, `scripts/*2a*`), `docs/AUDITORIA.md` — outros donos.
- `apps/api/src/db/sync-columns.ts` — intocável sem decisão humana (ledger).
- Nada aqui exfiltra segredos: nenhum token real está no repo (`.env*` ignorado; `.env.example` só com placeholders).

**Resumo executivo para decisão:** o código da frente logística está pronto, testado e aditivo; o único passo que falta para ir ao ar é ambiente com `MELHOR_ENVIO_*` (sandbox primeiro) e a decisão do §5. Deployar sem as credenciais é seguro e deixa a integração dormente; melhor ainda é deployar + sandbox + 1 etiqueta de teste antes de chamar de pronto.
