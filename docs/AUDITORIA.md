# Auditoria — Airsoft Americana (loja virtual)

- **Data do relatório:** 2026-12-09
- **Fonte:** auditoria externa da loja (`https://airsoftamericana.vercel.app`)
- **Status:** relatório salvo nesta documentação · execução registrada em `docs/BACKLOG_POS_AUDITORIA_LOJA_2026-12-09.md`

Este documento é o relatório da auditoria da loja. As fases de correção são
trabalhadas uma por vez, a partir deste relatório: cada fase tem prompt
explícito ("leia docs/AUDITORIA.md, faça só a fase X"), testes, commit e
avanço sequencial.

## Resumo executivo

A auditoria apontou divergências entre o que o site público mostrava e o que a
operação real suportava, além de falhas de higiene de dados herdadas do espelho
da loja antiga. As prioridades foram triadas em **alta** (bloqueio ou risco
imediato de confiança/operação) e **média** (dependência de validação ponta a
ponta e observabilidade).

## Achados — prioridade ALTA

1. **Operação de pedido e envio invisível para o cliente.**
   O rastreamento aceitava consulta, mas faltava linha do tempo real: código de
   rastreio, transportadora, previsão, último evento e link externo.
   Estados exigidos: Pedido aprovado → Em separação → Nota fiscal emitida →
   Etiqueta criada → Enviado → Em trânsito → Saiu para entrega → Entregue →
   Problema na entrega.

2. **Telefone inconsistente.**
   Link usava `5519984504992` (DDD 19); texto visual exibia `+55 55 19984-504992`.
   Formato correto: `+55 (19) 98450-4992`. Afeta confiança pré-compra.

3. **Home/catálogo dominados por produtos esgotados.**
   Priorizar estoque na home; mover seminovos/usados/esgotados para seções
   específicas. Esgotado → trocar "Comprar" por "Avise-me quando chegar".

4. **Validação de idade como regra de negócio.**
   Verificação de 18+ era feita no checkout e na entrega, sem prova pública.
   Validar no servidor com definição de categorias restritas, documentos
   aceitos, armazenamento e eliminação dos dados.

5. **Comunicação legal divergente.**
   Institucional cita PAC e SEDEX; termos citam transportadora também; página de
   frete só mostra PAC/SEDEX. Definir fonte única de verdade para modalidades e
   prazos, usar em produto, carrinho, checkout, e-mails e termos.

## Achados — prioridade MÉDIA

6. **Checkout sem prova ponta a ponta.** Validar em sandbox: webhooks de pagamento,
   reserva de estoque, emissão de NF, cancelamento, retorno pós-pagamento. Matriz
   de estados: aprovado / recusado / expirado / estornado / em análise.

7. **Conversão em PDP:** prazo por CEP junto ao preço, disponibilidade real,
   quantidade disponível, fotos adicionais, specs técnicas, compatibilidade,
   conteúdo da embalagem, garantia, FAQ, complementares. Item de airsoft precisa
   dizer o que acompanha e o que não acompanha.

8. **Busca e taxonomia mais comerciais** (profundidade da API, filtros por
   sistema, compatibilidade, marca, condição e estoque).

9. **Cookie banner com consentimento granular.** Separar essencial (carrinho/login)
   de analytics/remarketing/atendimento; scripts não essenciais só após escolha.

10. **Observabilidade.** Monitoramento de erro, logs de webhook, alertas de falha
    de pagamento e de pedido parado em "pago". Sem isso o pedido zera em silêncio.

## Reparos imediatos cobertos pela Fase 0

- Estoque travado: critério de alerta de estoque mínimo passava a considerar
  `physical − reserved` (reservas ativas não podem gerar alerta falso de baixa).
- Entidades HTML escapadas (`&#038;`, `&#8217;`, `&#x27;`, `&amp;`) nos textos
  importados do espelho: decodificação na exibição (`decodeHtmlEntities` /
  `cleanText`) e limpeza idempotente no banco (migração 035).
- Usuário "bloqueado" exibido como bloqueio operacional não alterável.

## Roadmap de fases

| Fase | Escopo |
|---|---|
| 0 | Reparos (estoque travado, entidades HTML, exibição de status) |
| 1 | Núcleo do pedido (ordens, itens, eventos, transições, status) |
| 2 | Estoque transacional (reserva/liberdade/consume com lock) |
| 3 | Pagamento sandbox (gateway configurável, sandbox, webhooks) |
| 4 | Dashboard novo (KPIs, funil, vendas, estoque) |
| 5 | Envio e rastreio (logística, timeline, cliente) |
| 6 | Avisos ao cliente (e-mail/WhatsApp por mudança de estado) |
| 7 | Segurança (hardening, RBAC, rate-limit, auditoria) |

Cada fase é executada isoladamente: ler este relatório, executar só a fase
pedida, rodar testes e typecheck, commitar e avançar para a próxima.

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
- [ ] Funciona em celular, teclado e leitor de tela; banner de cookies não bloqueia botões essenciais.
