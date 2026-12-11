# Auditoria Fase B — Regras de E-commerce (PED · EST · PAG · CHK · LEG · SEG)

- **Data:** 2026-12-10 · **Base:** `docs/REGRAS-ECOMMERCE.md` + relatório da Fase A
- **Método:** evidência no código/banco + testes focados + Browser (fluxo real até a soleira do pagamento, sem pagar).

## Veredito por regra

| Regra | Veredito | Evidência |
|---|---|---|
| PED-01 Estados + função central + evento | **Conforme (nomenclatura PT)** | `ORDER_TRANSITIONS`/`canTransition` no shared; transição só via `transitionOrder(InTx)` com lock da linha + `order_status_history` append-only. Equivalências: `aguardando_pagamento`=PENDING_PAYMENT, `em_analise_antifraude`/`aguardando_revisao_manual`=PAYMENT_REVIEW/ON_HOLD, `pagamento_aprovado`=PAID, `separacao`=PROCESSING, `preparando_envio`=PACKED, `enviado`=SHIPPED, `entregue`=DELIVERED, `cancelado`, `reembolsado`, `em_disputa/chargeback_recebido`. Ressalvas: LABEL_CREATED vive no envio (não é status do pedido) e DELIVERY_EXCEPTION é sinalizada por eventos de shipment/dashboard |
| PED-02 Tela do pedido completa | **Conforme** | Admin: detalhe do pedido com itens/cliente/endereço/pagamento; cliente: modal com status, pagamento (PIX copia-e-cola, validade), endereço, itens e recompra por variante |
| PED-05 Cancelamento por estado | **Conforme** | Transições validadas pela central; cancelamento libera reserva (`releaseStock`) e o fluxo de reembolso existe com teste dedicado (`admin-refund.test.ts`) |
| EST-01/02 Saldo e trava transacional | **Conforme** | `available = physical − reserved` em todo lugar; reserva com `FOR UPDATE` em `services/inventory.ts`; suíte de concorrência (20 compras simultâneas do último item: 1 vende, 19 rejeitam) verde na raiz |
| PAG-01 Gateway cadastrável, credencial cifrada | **Conforme** | `gateway_configs` com `credentialsEncrypted` (AES-GCM via `GATEWAY_SECRETS_KEY`), ambiente/provedor/métodos no admin; sandbox rotulado e recusado em produção |
| PAG-02 Confirmação só por webhook assinado/idempotente | **Conforme** | Adapters verificam assinatura HMAC com `timingSafeEqualHex` (testes de protocolo); eventos com unique `(provider,event_id)`; recuperação de pendentes no boot |
| PAG-03 Estados do pagamento | **Conforme** | `PAYMENT_STATUSES` no shared (pendente…chargeback) |
| PAG-04 Estorno pelo admin com permissão/motivo | **Conforme** | Rota de refund no admin com RBAC + motivo + testes (`admin-refund.test.ts`) |
| PAG-07 Gateway aceita airsoft (por escrito) | **Pendente do lojista** | Decisão §24.1 do documento-fonte — nenhum código resolve; não integrar provedor real sem essa confirmação |
| CHK-01 Visitante ou conta | **Corrigido nesta rodada** | Antes: “checkout exige conta”. Agora visitante finaliza com nome+e-mail (cria/reusa cliente sem senha); e-mail de **conta com senha** é recusado (409) para evitar takeover |
| CHK-02 Etapas + resumo sempre visível | **Conforme** | Página única em seções (identificação/endereço, entrega, pagamento, confirmações) com resumo do pedido permanente e totais do servidor |
| CHK-03 Validação em tempo real + CEP automático | **Conforme** | Validadores de CPF/e-mail/telefone no cliente (espelho dos schemas), ViaCEP preenche endereço no checkout (testado em `viacep.test.ts`) |
| CHK-04 18+ com nascimento + declaração, registro data/IP | **Corrigido nesta rodada** | Já havia declaração + `termsVersion/termsAcceptedAt/termsIp` no pedido e verificação por `bornAt/ageVerifiedAt` do cadastro. Faltava coletar o nascimento de quem não tinha: campo `Data de nascimento` no checkout, validação ≥18 no servidor (recusa menor e restrito sem data), gravação de `bornAt`+`ageVerifiedAt` no cliente |
| CHK-05 Sem gateway → “indisponível”, sem pedido | **Conforme** | Gateway resolvido antes de qualquer escrita; erro claro e nenhum pedido/reserva criados |
| CHK-06 PIX QR/copia-e-cola/prazo/tela que atualiza | **Corrigido nesta rodada (polling)** | Copia-e-cola, copiar e validade já existiam no detalhe do pedido; faltava a tela se atualizar sozinha — modal agora faz polling de 5s enquanto o pagamento está pendente |
| CHK-07 Cartão tokenizado (número nunca no servidor) | **Conforme** | Os 3 adapters reais **recusam** cartão sem `cardToken` (“tokenização no frontend”); número/CVV nunca chegam à API |
| CHK-09 Confirmação + e-mail do pedido | **Parcial** | Confirmação na tela com número/status e serviço de notificações ao cliente existente (`customer-notifications.ts`); a matriz completa de e-mails por etapa não foi auditada linha a linha nesta rodada |
| CHK-10 Idempotência | **Conforme** | `idempotency_keys` com unique + hash de payload (mesma chave/payload diferente = 409) + replay; testes concorrentes verdes |
| LEG-01 Aviso 18+ no rodapé e checkout | **Conforme** | Rodapé: frase explícita de venda exclusiva 18+ conforme a legislação; checkout: checkbox de confirmação quando há item restrito |
| LEG-03 Comércio eletrônico (CNPJ etc.) | **Parcial por configuração** | Rodapé exibe razão social/CNPJ vindos das Configurações (getCompanyData); se o admin não preencher, o bloco é omitido — depende do cadastro do lojista |
| LEG-05/06 Aceite registrado (versão/data/IP) | **Conforme** | `termsVersion`, `termsAcceptedAt`, `termsIp` gravados no pedido; evidência exportável ao chargeback já usa os três campos |
| SEG-01 HTTPS/headers/CSRF/rate limit | **Parcial** | Headers de segurança (loja+API), CSRF global no admin, rate limits de login/cadastro/esqueci/rastreio/admin-login. **Gap:** busca pública e validação de cupom não têm regra dedicada (proteção atual: cache do Data Cache e validação transacional de uso no checkout) |
| SEG-02 MFA/sessões/superadmin | **Conforme** | MFA com recovery codes, sessões revogáveis; senha padrão só existe no seed de dev |
| SEG-03 RBAC por função | **Conforme** | Papéis gerente/estoque/atendimento/marketing/financeiro (+superadmin) com matriz por módulo/ação |
| SEG-04 Máscaras CPF/telefone/endereço | **Parcial** | CPF e telefone mascarados nas respostas admin/cliente; endereço completo segue visível a quem opera o pedido (necessidade operacional) — mascarar endereço exigiria papel dedicado, fora desta rodada |
| SEG-05/06 Segredos cifrados; cartão fora do servidor | **Conforme** | Ver PAG-01/CHK-07 |
| SEG-08 Auditoria antes/depois | **Conforme** | `audit_logs` com before/after (texto pós-migration 037) nas ações sensíveis; ajuste de estoque e transições de pedido gravam histórico |

## Correções aplicadas (arquivos)

- `packages/shared/src/schemas.ts` — `checkoutSchema`: `birthDate` (formato ISO) e `guest` opcionais.
- `apps/api/src/services/checkout.ts` — resolução de visitante antes do hash/idempotência (anti-takeover por `passwordHash`), hash inclui nascimento/e-mail, verificação 18+ aceita e grava `bornAt/ageVerifiedAt` (CHK-01/CHK-04).
- `apps/api/src/routes/index.ts` — POST /api/checkout aceita visitante bem-formado sem sessão.
- `apps/api/src/services/checkout.test.ts` — 4 testes novos (guest feliz, anti-takeover 409, restrito sem data 400, menor recusado + adulto grava bornAt).
- `apps/store/src/app/checkout/CheckoutForm.tsx` — campos de e-mail (visitante) e data de nascimento (quando restrito), validações espelhadas, payload com `guest`/`birthDate`, textos de visitante na tela e no sucesso.
- `apps/store/src/app/conta/OrderDetailModal.tsx` — polling de 5s do detalhe enquanto o pagamento está pendente (CHK-06).

## Evidência de validação

- `tsc --noEmit`: api **0**, shared **0** (após rebuild do pacote), store **0**.
- `checkout.test.ts` (API): **18/18** — inclui os 4 novos de guest/idade e a concorrência de estoque.
- Suíte raiz: **123/123** (15 arquivos, zero type errors).
- Browser: checkout exibe campo de e-mail do visitante e data de nascimento com o item restrito no resumo; API religada e respondendo 200.

## Pendências honestas da Fase B

1. **PAG-07 / §24.1:** confirmação escrita do gateway (aceita réplicas de airsoft) é decisão do lojista — bloqueia integração real de provedor, não o sandbox.
2. **SEG-01:** criar rate limit dedicado para busca pública e validação de cupom (hoje mitigado por cache/transação, sem regra própria).
3. **SEG-04:** endereço completo nas telas operacionais de pedido — mascaramento total pede desenho de papel “ver endereço” com justificativa.
4. **CHK-09:** auditar a matriz de e-mails por etapa (recebido/aprovado/enviado/entregue…) na Fase C com RAS/FRE.
5. **PED-01 nomenclatura:** LABEL_CREATED e DELIVERY_EXCEPTION não são status de pedido na nossa modelagem (vivem no envio) — equivalência funcional existe, o nome é que difere do documento.
