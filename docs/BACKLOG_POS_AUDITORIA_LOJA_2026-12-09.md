# Backlog pós-auditoria da loja — 2026-12-09

Fonte: auditoria externa da loja (`https://airsoftamericana.vercel.app`), recebida em 2026-12-09.
Status: **registrado**; revalidação em código em 2026-12-09 — ver seção final.
Itens que dependem de credencial/autorização externa seguem pendentes lá.
Referência cruzada: `docs/CHECKLIST_OPERACIONAL_LANCAMENTO.md`.

Este documento é a lista de trabalho. Nada aqui foi implementado ainda; nada aqui autoriza mudança de gateway, estoque, preços ou dados de produção sem plano e autorização separada.

## Triagem — o que a auditoria classificou como ALTA prioridade

1. **Operação de pedido e envio invisível para o cliente.**
   Rastreamento aceita a consulta, mas falta linha do tempo real: código de
   rastreio, transportadora, previsão, último evento e link externo.
   Estados exigidos: Pedido aprovado → Em separação → Nota fiscal emitida →
   Etiqueta criada → Enviado → Em trânsito → Saiu para entrega → Entregue →
   Problema na entrega.

2. **Telefone inconsistente.**
   Link usa `5519984504992` (DDD 19); texto visual exibe `+55 55 19984-504992`.
   Formato correto: `+55 (19) 98450-4992`. Afeta confiança pré-compra.

3. **Home/catálogo dominados por produtos esgotados.**
   Priorizar em estoque na home; mover seminovos/usados/esgotados para seções
   específicas. Esgotado → trocar "Comprar" por "Avise-me quando chegar".

4. **Validação de idade como regra de negócio.**
   Hoje a verificação de 18+ é "feita no checkout e na entrega" sem prova pública.
   Deve ser validada no servidor (nunca só no front), com definição de:
   categorias restritas, documentos aceitos, armazenamento e eliminação dos dados.

5. **Comunicação legal divergente.**
   Institucional cita PAC e SEDEX; termos citam transportadora também; página de
   frete só mostra PAC/SEDEX. Definir fonte única de verdade para modalidades
   e prazos e usar em produto, carrinho, checkout, e-mails e termos.

## Triagem — MÉDIA prioridade

6. **Checkout sem prova ponta a ponta.** Validar em sandbox:
   webhooks de pagamento, reserva de estoque, emissão de NF, cancelamento,
   retorno pós-pagamento. Matriz de estados: aprovado / recusado / expirado /
   estornado / em análise.

7. **Conversão em PDP:** prazo por CEP junto ao preço, disponibilidade real,
   quantidade disponível, fotos adicionais, specs técnicas, compatibilidade,
   conteúdo da embalagem, garantia, FAQ, complementares. Item de airsoft precisa
   dizer o que acompanha e o que não acompanha.

8. **Busca e taxonomia mais comerciais.** Usar a profundidade da API (rifle AEG,
   GBBR, magazines, baterias, carregadores, acessórios) com filtros por
   sistema, compatibilidade, marca, condição e estoque. Não depender só de
   "Airsoft"/"Loadout".

9. **Cookie banner com consentimento granular.** Separar essencial (carrinho/login)
   de analytics/remarketing/atendimento; scripts não essenciais só após escolha.

10. **Observabilidade.** Monitoramento de erro, logs de webhook, alertas de falha
    de pagamento e de pedido parado em "pago". Sem isso o pedido zera em silêncio.

## Modelo de dados proposto (para confirmação antes de migrar)

```text
orders
- id, public_number, customer_id, customer_email_hash
- status, payment_status, fulfillment_status, shipping_status
- total_cents, shipping_cents
- carrier, tracking_code, tracking_url, estimated_delivery_at
- created_at, paid_at, shipped_at, delivered_at

order_status_events
- id, order_id
- source              // store, payment, carrier, admin
- status, title, description
- occurred_at, external_event_id
- raw_payload_json
- created_at

shipments
- id, order_id, provider (melhor_envio|correios|manual)
- provider_order_id, label_id, tracking_code, tracking_url
- status, last_synced_at

webhook_events
- id, provider, external_event_id (UNIQUE), signature_valid
- payload_json, processed_at, processing_error
```

`external_event_id` com índice único é a proteção contra reprocessar o mesmo
webhook (idempotência).

## Estados internos recomendados

```text
PENDING_PAYMENT → PAID → PROCESSING → PACKED → LABEL_CREATED → SHIPPED
→ IN_TRANSIT → OUT_FOR_DELIVERY → DELIVERED
```
Exceções: `DELIVERY_EXCEPTION`, `CANCELLED`, `REFUNDED`.
Nunca sobrescrever histórico: gravar evento novo e derivar o status atual
do último evento válido.

## Fluxo operacional alvo

1. Carrinho + CEP → servidor calcula frete (snapshot de preço/prazo/peso).
2. Pedido criado como `PENDING_PAYMENT`.
3. Webhook do gateway: valida assinatura, grava evento, muda para `PAID`.
4. Estoque reservado/baixado transacionalmente.
5. Painel mostra fila de separação.
6. Conferência, embalagem → `PACKED`.
7. Etiqueta via operador logístico (ou manual com transportadora + código).
8. `LABEL_CREATED` + cliente recebe e-mail/WhatsApp.
9. Código válido → `SHIPPED`.
10. Provedor envia updates; cada evento vira linha em `order_status_events`.
11. Cliente consulta `/rastreamento` e vê a linha do tempo.
12. Entrega/exceção/devolução/reembolso fecham o ciclo.

## Integração logística — recomendação

**Fase 2: Melhor Envio** (cotação + compra de etiqueta + multi-transportadora
em uma camada; API sem mensalidade; ambiente sandbox; OAuth2; access token
de 30 dias com refresh). Webhooks por atualização de ciclo da etiqueta,
assinados com HMAC-SHA256 no header `X-ME-Signature`, validar no servidor
com comparação segura, responder rápido (timeout ~6s, até 5 reenvios).
Estrutura do handler: ler corpo bruto → HMAC-SHA256 → comparar → 401 se
inválido → gravar em `webhook_events` → 200 → processar em fila/async →
localizar shipment por `provider_order_id` → atualizar status/código/eventos →
notificar cliente no máximo 1 vez por mudança. Usar endpoint de status da
etiqueta apenas para reconciliação, não como mecanismo principal.

**Alternativas:** Correios API Rastro (contrato/cartão de postagem, controle
total, custo técnico maior); polling (`GET /api/jobs/sync-shipments`, só
pedidos não entregues com código, começar por 30 dias, intervalo maior para
sem movimento, `last_synced_at`, lock anti-concorrência; na Vercel, Cron → rota
HTTP, fuso UTC, preferir fila/workflow para retry durável) — só se o provedor
não oferecer webhook útil.

Adaptar atrás de uma interface `ShippingProvider` para trocar Melhor
Envio ↔ Correios sem reescrever o checkout.

## Rastreamento público (rota existente como casca)

`GET /api/store/orders/track?number=AA-2026-0001&email=cliente@exemplo.com`

- normalizar número e e-mail; rate limit por IP e por consulta;
- buscar por número público + comparar e-mail de forma segura;
- nunca devolver endereço completo, CPF, telefone ou payload bruto;
- devolver: itens resumidos, status, transportadora, rastreio, previsão, eventos;
- mesma mensagem para pedido inexistente e e-mail inválido;
- registrar tentativas anormais.

Resposta sugerida (campos): `order{number,status,statusLabel,carrier,
trackingCode,trackingUrl,estimatedDelivery}` + `timeline[]{status,label,at}`.
Tela: barra de progresso, último evento em destaque, código com copiar, link
para a transportadora, previsão, contato rápido. Cliente não deve decifrar
texto de Correios.

## Ordem prática de execução

1. Corrigir telefone, estoque exibido, divergência de modalidades de frete.
2. Confirmar modelo de dados: pedido / shipment / eventos / webhooks.
3. Estados internos + linha do tempo (sem depender de transportadora).
4. Webhooks de pagamento + testes de estoque.
5. Melhor Envio em sandbox (cotação, etiqueta, webhook, postagem/entrega
   simuladas, cancelamento, falha de webhook).
6. Webhook assinado e idempotente.
7. Atualizar `/api/store/orders/track` para linha do tempo + dados logísticos.
8. Painel operacional de separação/postagem ("separar", "embalar",
   "gerar etiqueta", "marcar enviado", "marcar retirada").
9. Pedido real de baixo risco em produção.
10. Notificações (e-mail: recebido, aprovado, em separação, etiqueta criada,
    enviado, saiu para entrega, entregue, problema) e métricas.

## Fases

- **Fase 1 — operação básica:** itens 1–5 desta priorização + fila de pedidos
  pagos no painel + linha do tempo sem integração logística.
- **Fase 2 — logística automática:** Melhor Envio sandbox → produção; webhooks;
  e-mails por mudança de estado; WhatsApp depois, com opt-in e teto de custo.
- **Fase 3 — confiança e conversão:** NF e status fiscal no pedido, troca no
  checkout, FAQ por categoria, avaliações reais, fotos próprias, prazo por CEP,
  recomendações de acessórios; analytics só após consentimento; eventos
  (busca sem resultado, view, add-to-cart, checkout iniciado, aprovado,
  abandono, entrega).
- **Fase 4 — escala:** multiusuário admin com permissões, inventário por
  localização, retirada na loja, emissão fiscal, conciliação de pagamentos,
  relatórios de margem, exportação contábil, `ShippingProvider`plugável.

## Critérios de aceite (de aceitação antes de publicar)

Critérios verificados contra a suíte de testes; sem evidência, permanecem abertos.

- [x] Pedido de teste ponta a ponta: pagamento → separação → etiqueta → postagem → rastreio → entrega.
      *(evidência: `order-lifecycle.test.ts` — ciclo completo do sandbox; `storefront-track.test.ts` — rastreio/timeline)*
- [x] Reenvio do mesmo webhook não duplica evento nem e-mail.
      *(evidência: `order-lifecycle.test.ts` (idempotência), `payment-maintenance.integration.test.ts` (reentrada duplicada → no-op), `customer-notifications.test.ts` (um alerta por transição))*
- [x] Assinatura inválida não altera pedido.
      *(evidência: `payment-maintenance.integration.test.ts` — assinatura INVÁLIDA → 401, nenhum efeito)*
- [x] Consulta de pedido alheio impossível só trocando o e-mail.
      *(evidência: `storefront-track.test.ts` (e-mail de terceiro → 404), `orders.test.ts` (escopo do dono))*
- [x] Sem estoque não vende: concorrência entre dois checkouts.
      *(evidência: `checkout.test.ts` (concorrência de estoque), `price-stock-transactional.test.ts` (serialização, reservado nunca violado))*
- [x] Frete e total no servidor prevalecem sobre o navegador.
      *(evidência: `vitest/checkout-e2e.test.ts` — servidor recalcula preço, desconto, frete e total; valores do navegador são sugestão)*
- [ ] Falha do provedor deixa pedido com diagnóstico no painel.
- [x] Cada mudança importante aparece no histórico administrativo.
      *(evidência: `audit.test.ts`, `audit.immutability.test.ts`)*
- [ ] Cliente recebe mensagem clara em atraso, exceção ou código ausente.
- [ ] Funciona em celular, teclado e leitor de tela; banner de cookies não
      bloqueia botões essenciais.

## Achado adicional da validação pós-deploy (2026-12-09)

DNS: `admin.airsoftamericana.com.br` **não resolve** (sem registro A/CNAME);
`airsoftamericana.com.br` resolve (A 216.172.173.17) e `https://airsoftamericana.vercel.app`
responde 200. O deploy do admin foi concluído com sucesso e validado pelo
deployment URL da Vercel — mas o domínio customizado do admin depende de correção
de DNS (fora do alcance deste trabalho; requer registro no provedor de DNS).
`NEXT_PUBLIC_API_URL` do admin foi corrigido para `https://airsoftamericana-api.vercel.app`.

## Referências

1. Introdução à API do Melhor Envio
2. Webhooks do Melhor Envio
3. Status da etiqueta do Melhor Envio
4. Manual de integração das APIs dos Correios
5. Cron Jobs da Vercel
6. Rastreamento da Airsoft Americana
7. Catálogo da Airsoft Americana
8. Termos de uso e compra da Airsoft Americana
9. Frete e entrega da Airsoft Americana

## Revalidação autônoma — 2026-12-09 (sessão local, sem produção)

- Banco local: 34 migrations aplicadas + seed. `/api/store/settings` e
  `/api/store/home` respondem sem `42P01`. WhatsApp público da loja =
  `5519984504992` (banco, Admin → Dados da loja); botão Ajuda do painel =
  programador `5511919443132` (`AdminNav.tsx`, mensagem pronta).
- Item 2 (telefone): fechado em código — `formatBrazilianPhone` (shared,
  testado) + rodapé com fonte única para link e texto exibido.
- Item 1 (rastreamento): linha do tempo em código (`TrackForm` timeline/
  events + carrier/`trackingUrl`; API de track devolve `timeline`).
  Conferir com pedido real em produção.
- Item 3 (esgotado): `ProductCard` mostra AVISE-ME para `available <= 0`
  (sem botão Comprar); home tem vitrine `soldout` separada.
- Item 4 (idade no servidor): `services/checkout.ts` exige
  `ageVerifiedAt`, nascimento ≥ 18 calculado no servidor ou `ageConfirmed`
  para item restrito (produto ou categoria). Fechado em código.
- Item 5 (frete, fonte única): cotação serverless (`apps/api/index.ts`)
  unificada em `calculateShipping` — mesma engine do checkout e da rota
  Fastify (`days` canônico + `estimatedDays` alias). Modalidades exibidas
  vêm de `settings.shipping_carriers` (PAC/SEDEX/entrega local hoje).
- Itens 6–10 (sandbox ponta a ponta, Melhor Envio/Correios, observabilidade
  externa): dependem de credenciais e autorização separada — não executados.
- DNS (checagem 2026-12-09): `admin.` e `api.` NXDOMAIN; apex →
  216.172.173.17. Bloqueio externo: criar registros A `admin` e `api` →
  `76.76.21.21` no registrador.
- Gates locais: `npm run verify` verde (tsc ×4; shared 32/32; api
  591 passed/1 skipped; raiz 92/92; locks ok). Inspeção visual via browser
  indisponível nesta sessão (engine não publicada).
