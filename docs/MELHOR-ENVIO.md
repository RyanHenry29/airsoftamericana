# Melhor Envio — integração (Logística)

Estado: código completo e testado em PGlite; **desligado por padrão**. Liga sozinho quando o token existe no ambiente. Nada finge sucesso: sem credencial, toda a superfície responde 503 rotulado.

## O que está pronto

| Peça | Onde |
|---|---|
| Cliente da API (cotação, carrinho, checkout, geração de etiqueta, tracking) | `apps/api/src/services/shipping/melhor-envio.ts` |
| Aplicação do webhook (idempotente, transacional) | `apps/api/src/services/shipping/melhor-envio-webhook.ts` |
| Rota do webhook `POST /api/webhooks/melhor-envio` | `apps/api/src/routes/webhooks.ts` |
| Rotas admin: cotação, compra de etiqueta, sync | `apps/api/src/routes/melhor-envio-admin.ts` |
| Persistência | `shipments` (+`provider`, `provider_order_id`, `label_id`, `tracking_url`, `external_status`, `last_synced_at`), nova `shipping_webhook_events` (idempotência) — migração `036_shipping_provider` |
| Rótulos pt-BR na timeline | `packages/shared/src/domain.ts` (`SHIPMENT_EVENT_LABELS`) |

## Configuração (produção e sandbox)

```bash
MELHOR_ENVIO_ENV=sandbox            # production para valer
MELHOR_ENVIO_TOKEN=                 # painel Melhor Envio > Integrações > token do app
MELHOR_ENVIO_CLIENT_ID=             # opcional (fluxo OAuth2)
MELHOR_ENVIO_CLIENT_SECRET=         # opcional — também serve de secret de webhook
MELHOR_ENVIO_WEBHOOK_SECRET=        # opcional — sobrescreve o client secret
MELHOR_ENVIO_USER_AGENT=Airsoft Americana (suporte@airsoftamericana.com.br)
```

Sem `MELHOR_ENVIO_TOKEN`: `/api/admin/orders/:id/melhor-envio/*` → 503 `melhor_envio_not_configured`; webhook → 503 `webhook_not_configured` (fail-closed, nada é aceito sem assinatura).

## Webhook (configurar no painel do Melhor Envio)

- URL: `https://SUA-API/api/webhooks/melhor-envio`
- Assinatura: HMAC-SHA256 do **corpo bruto** com o secret do aplicativo, header `X-ME-Signature` (base64 ou hex — os dois são aceitos; comparação em tempo constante).
- Resposta rápida (200) após gravar o evento; o processamento acontece na mesma transação. Reentregas do mesmo corpo são descartadas (idempotente por sha256 do corpo); reentrega de evento não aplicado reprocessa.
- `order.delivered` move o pedido `enviado → entregue` pelo mesmo caminho transacional do painel (`transitionOrderInTx`), com alerta ao cliente no outbox (`order.entregue`). Pedido fora de `enviado` não é forçado — o evento fica na timeline.
- Etiqueta desconhecida (`provider_order_id` não cadastrado) fica pendente com `last_error = shipment_not_found` para reconciliação manual — nunca é descartada em silêncio.

## Fluxo de etiqueta no admin

1. `POST /api/admin/orders/:id/melhor-envio/quote` — cotação (não muta nada). Volumes padrão 30×20×40 cm com peso do pedido; corpo aceita override.
2. `POST .../buy` — recota no servidor (nunca confia no preço do cliente), carrinho → checkout (debita a carteira Melhor Envio) → gera etiqueta. Exige pedido em `pagamento_aprovado|separacao|preparando_envio`. Recusa se já existe expedição. **Gasto real de saldo** — conferir sandbox antes.
3. `POST .../sync` — consulta `/shipment/tracking` e atualiza status/código/timeline; `delivered` move o pedido para `entregue`.

Há ainda um varredor automático: `syncMelhorEnvioInTransit` roda no boot e a cada 15 min (mesmo agendamento da manutenção de pagamentos), consulta em lote as etiquetas em aberto e aplica o mesmo núcleo compartilhado — rede de proteção para webhook perdido. Sem `MELHOR_ENVIO_TOKEN`, é no-op declarado.

Remetente: endereço da loja + CNPJ em `Configurações → Dados da empresa` no painel (faltando CEP/rua/cidade/UF/CNPJ → 422 `sender_incomplete`).

## Limites honestos

- Sandbox: saldo fictício de R$ 10.000 na carteira; exige cadastro + token.
- O webhook não cria etiqueta; ele só reflete o que existe na plataforma.
- Cancelamento de etiqueta ainda não tem rota dedicada — usar o painel do Melhor Envio; o webhook registra `order.cancelled` na timeline.
- Rastreio público (`/api/store/orders/track`) continua servindo a timeline a partir do banco.

## Verificação

`npx vitest run --root apps/api src/routes/melhor-envio-webhook.test.ts src/services/shipping/melhor-envio.test.ts src/services/shipping/melhor-envio-sync.test.ts src/routes/melhor-envio-admin.test.ts`
cobre: 401 assinatura inválida, 400 JSON malformado, idempotência por corpo bruto,
transição `enviado→entregue` com outbox, `shipment_not_found` estacionado,
`order.posted` sem mudar status do pedido, compra de etiqueta com API mockada,
sync de etiquetas abertas e fail-closed sem secret.

## Verificação real (2026-12-10, suíte completa)

- `npx vitest run` (apps/api): **623 passed / 1 skip** — incluindo `melhor-envio.test.ts`
  (assinatura HMAC base64/hex, parsing, idempotência, cotação com fetch injetado) e
  `melhor-envio-webhook.test.ts` / `melhor-envio-admin.test.ts` (fluxo completo: compra →
  sync → entregue, 401/400/503, reentrega, recusa de serviço indisponível).
- Migração `036_shipping_provider` aplicada em PGlite nos testes sem drift de checksum.
- `tsc --noEmit` limpo em shared/api/admin/store; suíte raiz 92/92.

## Decisão pendente (do lojista, não técnica)

O fluxo manual permanece o oficial: `POST /api/admin/orders/:id/shipment` cria a expedição
e move `preparando_envio → enviado` (baixa de estoque). O webhook Melhor Envio **não**
transiciona o pedido em `order.posted`. Se a automação completa for desejada
(postagem → baixa de estoque automática), falta decidir:

1. `order.posted` transiciona `preparando_envio|separacao → enviado` (baixa de estoque no scan do correio), ou
2. manter manual (webhook registra timeline; operador confirma "Enviado" no painel como hoje).

Enquanto isso, `order.delivered` move `enviado → entregue` automaticamente (seguro: não mexe em estoque).

O botão "Comprar etiqueta" no painel ainda não existe (UI do admin é de outro setor); a API está pronta para ser chamada.
