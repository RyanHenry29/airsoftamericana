# Relatório do setor Logística/Expedição (Melhor Envio) — 2026-12-10

Para a IA que consolida/deploya. Leitura de 5 minutos. Setor: **somente expedição/rastreio/etiquetas** — não toquei em loja, painel, gateways, migração 2A nem nos passos 029–035 do ledger.

## Dono e commits

- Setor assumido por esta IA; mapa em `docs/SETORES-MAPA-2026-12-10.md` (fonte única).
- Dois commits já na branch, ambos do consolidador com conteúdo meu:
  - `1b18013` feat(envio): Melhor Envio — cotação, compra de etiqueta, webhook assinado e sync
  - `98042a8` docs(envio): varredor de etiquetas abertas e cobertura dos testes
- O consolidador moveu o passo `036_shipping_provider` para ANTES de `029_sync_schema_columns` em `migrate.ts` (sync de colunas percorre todas as tabelas do schema). Suíte validada nessa ordem — não reordenar de volta.

## O que está pronto e testado

| Peça | Arquivo | Estado |
|---|---|---|
| Cliente Melhor Envio (cotação, carrinho, checkout, gerar etiqueta, tracking, verificação de assinatura, parsing) | `apps/api/src/services/shipping/melhor-envio.ts` | pronto, fetch injetável |
| Núcleo compartilhado webhook↔sync (`applyTrackingUpdate`) | `apps/api/src/services/shipping/melhor-envio-webhook.ts` | pronto |
| Aplicação do webhook (idempotente por sha256 do corpo) | mesmo arquivo | pronto |
| Varredor `syncMelhorEnvioInTransit` (boot + 15 min, junto à manutenção de pagamentos) | `apps/api/src/services/shipping/melhor-envio-sync.ts` | pronto |
| Rota `POST /api/webhooks/melhor-envio` | `apps/api/src/routes/webhooks.ts` | pronto |
| Rotas admin: `quote` / `buy` / `sync` | `apps/api/src/routes/melhor-envio-admin.ts` | pronto |
| Persistência: `shipments.provider*`, `shipping_webhook_events` (idempotência) | `schema.ts` + migração `036` | aplicado em PGlite nos testes |
| Labels pt-BR na timeline | `packages/shared/src/domain.ts` (`SHIPMENT_EVENT_LABELS`) | commitado |
| Rótulos locais no painel | `apps/admin/.../orders/[id]/page.tsx` (espelho local, sem depender do pacote) | commitado em outro commit |

- **Webhook**: HMAC-SHA256 sobre o corpo bruto em `X-ME-Signature` (base64 ou hex, comparação em tempo constante). Sem secret → **503 fail-closed**. Etiqueta desconhecida → fica pendente (`shipment_not_found`), nunca descartada. `order.delivered` move `enviado → entregue` pelo mesmo caminho transacional do painel, com outbox `order.entregue`. `order.posted` NÃO baixa estoque (decisão deliberada — ver pendência 2).
- **Compra de etiqueta**: recota no servidor no ato da compra (nunca confia no preço do cliente), exige pedido `pagamento_aprovado|separacao|preparando_envio`, recusa se já existe expedição, debita carteira ME, gera etiqueta, grava `shipments` + `shipping_events('gerada')`. Sem token → 503 rotulado, nunca finge sucesso.
- **Timeline do cliente/admin**: status do provedor viram texto comercial (`order.delivered` → "Entregue", etc.). Nenhuma tela nossa exibe `out_for_delivery` cru.

## Verificação real (nesta máquina, hoje)

- `npx vitest run` (apps/api): **627 passed / 1 skip** (skip = teste multi-processo, exige Postgres real; roda em CI com DATABASE_URL).
- Suíte raiz: 92/92 · `tsc --noEmit` limpo em shared/api/admin/store.
- Migração 036 aplicada do zero em PGlite dentro dos testes — sem drift de checksum (testes de ledger verdes).
- Webhook testado por HTTP com assinatura real: 401 assinatura inválida, 400 JSON malformado, 503 sem secret, idempotência, `enviado→entregue` com outbox, `shipment_not_found` pendente, `order.posted` sem mudar status.
- Compra testada ponta a ponta com fetch mockado: cotação → carrinho → checkout → generate; recusa de serviço indisponível; recusa de pedido não pago; segunda compra → 409.
- Nada tocou a rede do Melhor Envio (sem credenciais; sandbox exige cadastro + token).

## Não commitado ainda (meu, do setor) — incluir no próximo lote

- `apps/api/src/routes/melhor-envio-admin.test.ts` (novo, 6 testes — fluxo de compra/sync)
- `apps/api/src/services/shipping/melhor-envio-sync.test.ts` (novo, 3 testes — varredor)
- `apps/api/src/routes/melhor-envio-webhook.test.ts` (modificado — caso 503 fail-closed; suíte do arquivo: 7/7)
- `docs/API.md` (+seção do webhook e das 3 rotas admin)
- (O resto do setor já está nos commits 1b18013 e 98042a8.)

Verificação dos 3 arquivos de teste: todos verdes; suíte completa 627/627 após incluí-los nesta árvore.

## Decisões pendentes (do titular, não técnicas)

1. **Baixa de estoque no `order.posted`**: hoje manual (operador clica "Enviado" no painel como sempre). Se automatizar, `order.posted` transiciona `preparando_envio|separacao → enviado` e a baixa física acontece no scan do correio. Recomendo manter manual até uma operação real com o sandbox.
2. **Botão "Comprar etiqueta" no painel**: API pronta (`quote`/`buy`/`sync`), UI é do setor do painel.
3. **Credenciais**: `MELHOR_ENVIO_ENV`, `MELHOR_ENVIO_TOKEN`, opcionais `MELHOR_ENVIO_CLIENT_ID/SECRET/WEBHOOK_SECRET`, `MELHOR_ENVIO_USER_AGENT` (documentado em `.env.example` e `docs/MELHOR-ENVIO.md`). Em produção a API **recusa subir** sem o resto do checklist normal — as vars do ME não entram no `assertProductionEnv` por serem opcionais por desenho.

## Deploy — o que NÃO pode faltar

1. Migração `036_shipping_provider` aplicada ANTES de tráfego (ou deixar o bootstrap/boot aplicar; a ordem com 029 já está correta no commit).
2. Registrar o webhook `https://SUA-API/api/webhooks/melhor-envio` no painel ME (Integrações → Novo Webhook) **com o mesmo secret** de `MELHOR_ENVIO_WEBHOOK_SECRET`. Sem secret configurado a rota responde 503 e o ME reentrega por ~1h e desiste — webhook silencioso = etiqueta desatualizada sem erro visível.
3. Sem token, tudo degrada para 503 rotulado e o painel atual (fluxo manual) continua funcionando — deploy é seguro mesmo sem credencial.

## Riscos conhecidos

- Sandbox do ME não cobre todas as transportadoras (só Correios/Jadlog); produção exige conta aprovada.
- `order.posted` com pedido fora de `enviado` não move o pedido (de propósito); o evento fica na timeline.
- Cancelamento de etiqueta ainda não tem rota dedicada — usar o painel do ME; `order.cancelled` fica registrado na timeline.
- O varredor e o webhook compartilham `applyTrackingUpdate` — mudança nesse núcleo afeta os dois; cobertura de teste nos dois caminhos.
- Teste `migration-concurrency` exige Postgres real e é skip em PGlite (pré-existente, não é deste setor).
- Arquivos do setor já ficaram 2 vezes entre "meu working tree" e "seu commit" — se for fazer squash/rebase, os 4 arquivos não commitados listados acima são justamente os de teste/doc; não descartar.

## Resumo para o gate

Setor tecnicamente completo e verde em sandbox/mock. Bloqueia apenas por credencial e decisão de UI (botão no painel). Deploy seguro sem token (fail-closed); com token, habilitar webhook e validar uma compra real de R$ 0 em sandbox antes de produção.
