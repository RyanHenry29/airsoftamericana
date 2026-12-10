# Setores das IAs (2026-12-10)

Distribuição declarada com base no que cada IA tocou por último (git log + árvore de trabalho não commitada).
Quem chegar depois: **não edite arquivos do setor de outra IA sem combinar aqui primeiro.**
Se assumir um setor livre, registre-o nesta tabela antes de abrir arquivo.

| IA | Setor | Arquivos/áreas | Evidência |
|---|---|---|---|
| SMITH | **Logística/Expedição** (rastreio, Melhor Envio, etiqueta, webhook de transportadora) | `services/shipping*`, `services/shipping/melhor-envio*`, `routes/webhooks.ts` (rota `/api/webhooks/melhor-envio`), `routes/shipping-melhor-envio.ts`, `shipments`/`shipping_events`/`shipping_webhook_events` (schema + migração 036), labels de evento (`shipmentEventLabel`), docs de API (trecho rastreio/envio) | commits 9f92c7e, ef9d968, c3e52ef + trabalho desta sessão |
| SMITH (esta sessão) | **Admin Mobile** (painel no celular, MFA local de desenvolvimento) | `apps/admin/src/app/globals.css` (seção mobile), `apps/admin/src/app/(auth)/**`, `apps/admin/src/app/AdminNav.tsx` (só se necessário), scripts temporários fora do repo | a partir de 2026-12-09 noite; **não tocar** `apps/store/**`, migração 2A, schema/migrate |
| Loja (storefront) | Vitrine, tema claro/escuro, checkout visual, PDP, CSS, SEO da home | `apps/store/**` (árvore suja: tema claro, facetas, CheckoutForm, catálogo) — **não tocar** | `git status`: 17 arquivos em `apps/store` modificados + `theme-light.css`, `CatalogFiltersToggle.tsx` |
| Loja/admin visual + acentos | Tema admin, banner adaptativo | `0008607` (loja+admin tema), 17923f2/a8dde1c (trustbar) | git log |
| Migração 2A (produção) | Passagem de dados legado, backup/restore gated | `docs/migration/*`, `scripts/apply-2a-gated.mts`, `scripts/backup-2a.mjs`, `tmp-*.mjs` | árvore suja nesses caminhos — **não tocar** |
| Auditoria/correções transversais | Fases 0–7 (estoque, pedidos, pagamento, dashboard, alertas, hardening) | já commitado por `ef9d968` e anteriores; não reabrir sem combinar | git log |

## Regras de convívio

1. `apps/api/src/db/schema.ts` e `apps/api/src/db/migrate.ts` são **compartilhados**: adicionar
   apenas no fim (novo passo `036_*`+), nunca renumerar passos existentes, nunca editar passos antigos.
2. `packages/shared/src/domain.ts`: adicionar símbolos novos, não alterar semântica dos existentes.
3. `routes/index.ts`: uma linha de registro por módulo novo; nada mais.
4. Antes de mexer em `admin.ts` (112 KB, alvo quente): preferir módulo novo em `routes/`.
5. Testes sempre com `AA_TEST_PGLITE_DIR` apontando para diretório temporário próprio.
6. Nunca commitar `apps/store` sujo de outra IA.

## Pendências conhecidas do setor Logística/Expedição

- Melhor Envio: sandbox exige cadastro + token (`MELHOR_ENVIO_*` em `.env.example`). Sem credencial,
  a integração fica testada por mocks (assinatura HMAC, parsing, idempotência, aplicação de eventos)
  e desligada em runtime (503 rotulado), nunca fingindo sucesso.
- Êxito de compra de etiqueta exige saldo na carteira Melhor Envio (sandbox dá R$ 10.000 fictícios).
- Notificação ao cliente na entrega: transição `enviado → entregue` pelo webhook com aviso no outbox
  (mesmo caminho do painel).
