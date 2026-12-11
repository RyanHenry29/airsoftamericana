# Auditoria Fase C — Regras de E-commerce (FRE · RAS · CON · POS)

- **Data:** 2026-12-10 · **Base:** `docs/REGRAS-ECOMMERCE.md` + auditorias das Fases A/B
- **Método:** evidência no código/banco + testes focados + Browser (fluxo real no carrinho, sem finalizar pagamento).

## Veredito por regra

| Regra | Veredito | Evidência |
|---|---|---|
| FRE-01 Cotação por CEP com prazo+manuseio | **Corrigido nesta rodada** | `resolveShippingOptions` já cotava no Melhor Envio (com fallback em tabela registrado em log). Faltava o prazo de manuseio: novo `handling_days` nos settings somado ao prazo de PAC/SEDEX e das opções do Melhor Envio |
| FRE-02 Peso/dimensões obrigatórios; volumétrico | **Parcial** | Variante tem `weightGrams` + `length/width/height_cm` (migration 040 aplicada no banco local nesta rodada) e a readiness sinaliza `hasShippingData`. A cotação do Melhor Envio ainda usa volume fixo 30×20×40 — usar as dimensões reais por variante exige estender o `ShippingInput` (próxima rodada) |
| FRE-03 Frete grátis por regra exibida | **Conforme** | Limite único nos settings (`free_shipping_from_cents`); exibido na PDP, no checkout e agora também no carrinho (CAR-07 abaixo) |
| FRE-04 Retirada na loja | **Corrigido nesta rodada** | Nova opção **“Retirar na loja”** (grátis, pronta em `handling_days`) sempre presente nas cotações — fallback e Melhor Envio; exibida como “retire na loja” no checkout e na PDP |
| FRE-05 Restrição de transporte por item | **Parcial (dado)** | Não há flags de periculosidade na variante (gás/bateria/arma) para bloquear serviços; a modelagem dessas flags é pré-requisito. Nada foi inventado por texto de produto |
| FRE-06 Seguro/valor declarado | **Conforme (via Melhor Envio)** | A cotação real envia `insurance = subtotal` ao provedor; no fallback em tabela não há seguro (declarado no log/fonte da cotação) |
| FRE-07 Frete no carrinho antes do cadastro | **Corrigido nesta rodada** | Carrinho ganhou cálculo de frete por CEP reusando `/api/shipping/quote` com os itens do servidor — sem exigir login |
| FRE-08 Prazo de postagem + alerta de atraso | **Parcial** | Postagem configurável via `handling_days` (novo) e somada aos prazos; alerta de entrega atrasada já existia no dashboard (`deliveryOverdue`). Configurar o valor é decisão do lojista (§24.5) |
| CAR-07 Barra de progresso do frete grátis | **Corrigido nesta rodada** | Barra com `role=progressbar` no resumo do carrinho: “Faltam R$ X para frete grátis” / “Você ganhou frete grátis” |
| RAS-01 Rastreamento por número+e-mail; Meus pedidos | **Conforme** | `/rastreamento` com timeline e Minha conta → Pedidos com detalhe por pedido |
| RAS-02 Rastreio automático + rotina de conferência | **Conforme** | Webhooks de transportadora (Melhor Envio) atualizam envios; rotinas de manutenção/reconciliação rodam no boot e em intervalo |
| RAS-03 E-mails por etapa | **Corrigido nesta rodada (pedido recebido)** | Já existiam aprovado, separação, enviado (com transportadora/código), entregue, cancelado, reembolsado e disputa. Faltava o “pedido recebido”: criado o alerta `order.recebido` disparado **só no caminho novo do checkout** (replays de idempotência não reenviam). “Saiu para entrega”/“problema na entrega” dependem dos eventos da transportadora (backlog) |
| RAS-04 WhatsApp opcional com consentimento | **Pendente (decisão/custo)** | Registrado no próprio serviço de notificações como pós-roadmap (opt-in + teto de custo) |
| RAS-05 Alerta de envio parado | **Conforme** | Dashboard conta envios com entrega atrasada/problema clicáveis |
| RAS-06 Link do e-mail para a própria loja | **Corrigido nesta rodada** | E-mails ao cliente agora terminam com “Acompanhe seu pedido em {STORE_URL}/rastreamento (número + e-mail)” |
| CON-04 Páginas institucionais próprias | **Corrigido nesta rodada (faltantes)** | Já existiam `/trocas`, `/faq`, `/frete`, `/termos`, `/privacidade`, `/atendimento`, `/rastreamento`, `/institucional`, `/por-que-comprar` — diagnóstico antigo desatualizado. Faltavam **Como comprar** e **Trabalhe conosco**: criadas, linkadas no rodapé e no sitemap (que também ganhou `/faq` e `/trocas`, antes fora da lista) |
| POS-01 Arrependimento 7 dias (página + fluxo) | **Parcial** | Página `/trocas` cobre o direito (art. 49 CDC) com reembolso integral; o fluxo hoje é manual via atendimento com número do pedido |
| POS-02 Garantia legal + fabricante por produto | **Conforme** | Página `/trocas` (30/90 dias CDC) + `garantia_dias` por produto exibido na PDP (“Condição e procedência”) |
| POS-03/04 Solicitação de troca na conta + logística reversa | **Pendência P1 (módulo)** | Exige entidade de solicitações com estados próprios no admin — fora do escopo mínimo desta rodada; o canal atual (atendimento com nº do pedido) está documentado na página |
| POS-05 Seminovos/usados com garantia visível | **Conforme** | Seção própria em `/trocas` + condição/selo/garantia na PDP |
| POS-06 Políticas em páginas próprias | **Conforme** | `/trocas` e `/termos` são páginas distintas, linkadas separadamente no rodapé |

## Correções aplicadas (arquivos)

- `apps/api/src/services/settings.ts` — `handling_days` (opcional, default 0) nas condições comerciais.
- `apps/api/src/services/shipping.ts` + `shipping/quote.ts` — manuseio somado aos prazos; opção **Retirar na loja** sempre presente; seguro já ia no subtotal ao Melhor Envio.
- `apps/api/src/services/customer-notifications.ts` — alerta `order.recebido` + link de rastreamento da loja em todo e-mail ao cliente.
- `apps/api/src/services/checkout.ts` + `routes/index.ts` — disparo do “pedido recebido” só no caminho novo (com `config` no contexto), best-effort sem derrubar o checkout.
- `apps/store/src/app/cart/CartItems.tsx` + `css/layout.css` — cotação por CEP no carrinho e barra de progresso do frete grátis (FRE-07/CAR-07).
- `apps/store/src/app/checkout/CheckoutForm.tsx` + `[slug]/ShippingQuote.tsx` — prazo da retirada exibido como “retire na loja”.
- `apps/store/src/app/como-comprar/page.tsx` e `trabalhe-conosco/page.tsx` — páginas novas no molde institucional (settings como fonte, sem dados inventados).
- `apps/store/src/app/components/Footer.tsx` — links para as páginas novas; `lib/sitemap-entries.ts` — `/faq`, `/trocas`, `/como-comprar`, `/trabalhe-conosco` no sitemap.
- `apps/api/src/services/shipping/quote.test.ts` + `vitest/sitemap-entries.test.ts` — expectativas atualizadas (retirada presente; 18 estáticos).

## Incidente de ambiente resolvido no caminho

O carrinho passou a responder 500 (`column "length_cm" does not exist`): a migration **040_variant_dimensions** (trabalho paralelo já presente no repo) não tinha sido aplicada ao banco local. Aplicada nesta rodada (`db:migrate`: 1 aplicada) — carrinho e cotação voltaram a funcionar e as dimensões por variante passam a existir também localmente.

## Evidência de validação

- `tsc --noEmit`: api **0**, store **0**.
- Testes focados: shipping/quote + checkout + customer-notifications = **28/28**; suíte raiz **123/123** (após ajustar a contagem do sitemap).
- Browser (sessão real com item no carrinho): barra exibe “Você ganhou frete grátis nesta compra” (subtotal R$ 998,00 ≥ limite), cotação por CEP retorna PAC, SEDEX, Entrega local e **Loja · Retirar na loja**; `/como-comprar` e `/trabalhe-conosco` com h1/título corretos e sem overflow.

## Pendências honestas da Fase C

1. **FRE-02 volumétrico real:** a cotação do Melhor Envio ainda usa volume fixo 30×20×40; usar `length/width/height_cm` somados por item exige estender o contrato `ShippingInput`.
2. **FRE-05 restrições:** faltam flags de periculosidade na variante (gás/bateria) para bloquear serviços por transportadora.
3. **RAS-03 complementares:** e-mails de “saiu para entrega” e “problema na entrega” dependem da taxonomia de eventos da transportadora.
4. **RAS-04:** WhatsApp transacional segue como decisão de custo/opt-in (§24).
5. **POS-03/04:** módulo de solicitações de troca/devolução na conta com estados no admin — P1 desenhado, não implementado nesta rodada.
6. **FRE-08:** valor de `handling_days` e transportadoras aceitas (§24.5) são configuração/decisão do lojista.
