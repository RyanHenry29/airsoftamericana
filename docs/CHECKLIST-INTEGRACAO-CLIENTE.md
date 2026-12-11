# Checklist de integração do cliente — Airsoft Americana (novo sistema)

Premissa: **a estrutura está completa e verificada** (loja, painel, pagamentos plugáveis,
antifraude/chargeback, frete, e-mails transacionais). O que falta é **plugar os acessos do
cliente**, nesta ordem. Nada aqui exige mudança de código — são configurações e credenciais.

## 1. Catálogo (peso, estoque, SKUs reais)
- [ ] Acesso a entregar **pelo cliente** (ele detém o wp-admin): export autenticado
      (Produtos → Exportar, CSV com `Weight`, `Stock`, SKUs reais) **ou** chaves
      WooCommerce REST read-only (`wc/v3`) para leitura programática.
- Painel: **Produtos → Importar** (prévia antes/depois; casa por SKU ou slug com os 313 já migrados).
- Conferir: 67 produtos variáveis (cadastrar variações), categoria `geral`, 2 sem imagem.
- Estado atual: 313 importados localmente via API pública; **105 com peso** extraído das fichas;
  imagens já re-hospedadas em `public/produtos-migrados/` (38 MB, 628 arquivos).

## 2. E-mail transacional (Resend)
- [ ] API key Resend + **domínio verificado** (SPF/DKIM) + endereço remetente.
- Onde: variável de ambiente `RESEND_API_KEY` / `MAIL_FROM` no deploy (Vercel/env do servidor).
  No dev local, colar em `apps/api/.env.local` e reiniciar a API (o loader `src/load-env-local.ts`
  carrega o arquivo antes do config; env real sempre vence).
- Verificar: bloco “Saúde das integrações” no painel (Recebimentos) sai de Falha → Operante;
  testar recuperação de senha e lembrete de carrinho.

## 3. Frete (Melhor Envio)
- [ ] Token da conta Melhor Envio (+ ambiente sandbox/produção).
- Onde: `MELHOR_ENVIO_TOKEN` / `MELHOR_ENVIO_ENV` no deploy.
- Verificar: cotação por CEP na PDP/carrinho/checkout; sem token, a tabela interna continua valendo.

## 4. Pagamentos (gateway — decisão do cliente com aceite por escrito para réplicas)
- [ ] Escolher provedor (Mercado Pago, PagBank, Cielo ou personalizado) **com confirmação de que
      aceita réplicas de airsoft/armas de pressão**.
- [ ] Credenciais + segredo de webhook de cada provedor ativado; cadastrar a URL de webhook
      (`/api/webhooks/<provider>`) no painel do provedor.
- Onde: **Painel → Recebimentos** (credenciais cifradas no servidor; bloco “Saúde das integrações”
  mostra falhas de credencial). Sem gateway ativo, o checkout responde “pagamento indisponível” (correto).
- Verificar: compra de teste em sandbox/ambiente de homologação + webhook assinado.

## 5. Domínio e deploy
- [ ] Apontar `airsoftamericana.com.br` para a Vercel (loja) e manter `airsoftamericana-admin.vercel.app` (painel).
      Redirects 301 das URLs antigas (`/produto/:slug/`, `/categoria-produto/...`) já estão no código.
- [ ] Seed de produção é o **bootstrap-prod** (sem nenhum item [DEMO]) — nunca `db:seed` em produção.
- [ ] MFA do admin de produção: gerado pelo dono no primeiro login (tela de setup com QR/chave).
- [ ] Antes do primeiro migrate em produção: UPDATE do ledger `029_sync_schema_columns`
      (SQL na seção “Encerramento” de `docs/VERIFICACAO-SESSAO-SENIOR-2026-12-10.md`).
- [ ] `push` com escopo de workflow (CI roda `npm run verify` + E2E).

## 6. Extras (quando houver conta)
- [ ] **Google Merchant Center**: conta + verificar política para produtos de airsoft;
      feed pronto em `https://<loja>/feed.xml`.
- [ ] **Sentry/uptime**: DSN/serviço de monitoramento (código já tem OpenTelemetry/Prometheus
      e `/health/detailed`).
- [ ] **NF-e**: método definido com o contador (hoje: chave + URL manual por pedido, funcionando);
      emissor externo entra como integração nova se o cliente já tiver contrato.

## 7. Regras comerciais finais (tela Dados da loja — valores atuais são do seed)
- [ ] Desconto PIX (hoje 7%) e se acumula com cupom · parcelas (hoje 3x sem juros, mín. R$ 90)
- [ ] Frete grátis (hoje acima de R$ 799) · prazo de postagem · horário oficial · política de troca p/ seminovos

Ordem recomendada de plug-in: **1 → 2 → 3 → 4 (sandbox) → 5 → 4 (produção) → 6/7**.
