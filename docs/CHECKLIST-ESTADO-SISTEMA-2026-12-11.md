# Checklist do estado do sistema — 2026-12-11

Levantado por comando executado (nada de memória): `npm run verify`, E2E completo,
API local `/health/detailed`, dashboard do painel e importações medidas.

## ✅ TEM (verificado funcionando)

- **Gate completo verde**: `npm run verify` exit 0 — shared 32 · API **701 passed | 1 skipped** ·
  raiz 125 · locks limpos. `tsc` 0 nos 4 projetos.
- **E2E real (Playwright): 25/25** — auth/MFA/passkey, CRUD admin, importação CSV, loja e QuickView.
- **Loja**: catálogo com filtros/facetas, PDP completa (frete por CEP, PIX/parcelas do servidor,
  avaliações PDP-04, perguntas PDP-08, Q&A com JSON-LD), carrinho/checkout com 18+, tracking.
- **Pagamentos plugáveis**: sandbox (teste), Mercado Pago, PagBank (oficial), Cielo + gateway
  genérico universal; webhook assinado/idempotente; health block ADM-06 no painel.
- **Antifraude/chargeback**: score por faixas, fila de revisão, central de contestações com PDF.
- **Painel**: dashboard de ação, estoque transacional, cupons, relatórios (vendas/margem/estoque
  parado/abandono CSV), moderação de avaliações e perguntas, auditoria, RBAC+MFA.
- **Catálogo real migrado (local)**: 313 produtos + 53 categorias da API pública do WooCommerce;
  imagens re-hospedadas (**628 arquivos, 38 MB**, zero falhas); **105 com peso extraído das fichas**;
  listagem pública local com **107 produtos** (104 migrados + 3 demo). Feed `/feed.xml` acompanha (107 itens).
- **Ferramentas do agente instaladas**: `CLAUDE.md` do Karpathy (raiz, com seção do projeto),
  skill `karpathy-guidelines`, plugin **claude-smart 0.3.19** p/ OpenCode (backend Reflexio
  respondendo na 8071; carrega no próximo restart do OpenCode), **Spec Kit CLI 1.5.1.dev0**
  via `uv tool install`, skill `webapp-testing` copiada (scripts Python — requer
  `pip install playwright` para rodar).

## 🔴 QUEBRADO / INCOMPLETO (com evidência)

| Item | Evidência | Dono do conserto |
|---|---|---|
| 208 dos 313 migrados **sem peso** → fora da vitrine (CAT-02) | dashboard local "sem peso"; `weight_grams=0` | Export wp-admin do cliente **ou** preencher no painel (filtro Prontidão) |
| 67 produtos **variáveis** importados como simples (variações não cadastradas) | endpoint público de variações = 404 (Woo sem auth) | Mesmo export autenticado, ou cadastro manual no painel |
| 2 migrados **sem imagem** | contagem do importador (`noImage: 2`) | Foto no painel ou no export |
| **Nenhum gateway habilitado** (local e prod atual) | `/health/detailed`: `enabled_gateways:0` | Credenciais do cliente no painel (Recebimentos) |
| E-mail **Falha** / Frete **Degradado** no ambiente local | bloco Saúde das integrações | `RESEND_API_KEY`+domínio; `MELHOR_ENVIO_TOKEN` no deploy |
| Dashboard web do claude-smart não subiu | porta **3001 ocupada pelo admin** (aviso do instalador) | `DASHBOARD_PORT` livre se quiser a UI web; plugin/aprendizado OK |
| **Spec Kit sem `init`** | CLI instalado, scaffold não gerado no repo | Opcional: rodar `specify init` quando uma feature nova pedir spec-first |
| Deploy de produção pendente | ledger 029 exige UPDATE pré-migrate; push aguarda escopo workflow; DNS não apontado | Dono (SQL está no relatório de encerramento) |

## 🟡 MELHORAR (priorizado, sem depender do cliente)

1. **Peso por especificação textual mais ampla** — já extraídos 105/313; os restantes não trazem
   peso no texto público. Não inventar: só o export autenticado resolve em lote.
2. **Hierarquia das 53 categorias** — vieram planas; recriar a árvore (parent) via importação
   autenticada ou cadastro manual AGRUPA departamentos no mega-menu.
3. **P2 de produto**: segmentação de e-mail (SEO-07, precisa de base de interesse), kits/combos
   (CAT-14), comparador (NAV-06), fidelidade (CON-08), contagem de inventário (EST-08).
4. **Cold-start em dev**: primeiro hit de rota nova pode sair vazio (cache de fetch) — mitigado
   no E2E com reload; em produção (build) não se aplica.

## ⛔ BLOQUEADO (decisão/acesso do cliente — checklist próprio)

Ver `docs/CHECKLIST-INTEGRACAO-CLIENTE.md`: aceite do gateway p/ airsoft, credenciais
(MP/PagBank/Cielo/genérico), Resend+domínio, Melhor Envio, export wp-admin com peso/estoque,
conta Merchant Center, Sentry/uptime, regras comerciais finais, NF-e com contador.

## Estado dos testes desta rodada

- `npm run verify`: **exit 0** (antes das últimas edições de painel/extração, que foram
  revalidadas por `tsc` 0 + testes focados 15/15 admin + 5/5 extração de peso).
- E2E: **25/25** (execução anterior, código de loja/painel sem mudanças funcionais desde então).

## Atualização por etapas (2026-12-11, rodada seguinte)

- **Peso**: +31 extraídos (padrões `gr`, `oz`, milhar por vírgula, itens ≥5g; guardas
  anti-gatilho/“(cada)”) → **105/313 com peso**; listagem local **109 produtos** (104 migrados + 3 demo).
- **Categorias**: árvore reconstruída do Woo público (53 categorias, **8 raízes/departamentos**);
  barra de categorias da loja exibe só os departamentos.
- **Ferramentas instaladas e conferidas**: CLAUDE.md do Karpathy na raiz (+ seção do projeto),
  skill `karpathy-guidelines`, `webapp-testing` copiada (requer `pip install playwright`),
  **Spec Kit CLI 1.5.1.dev0** via uv (`specify init . --integration opencode` testado em scratch, exit 0;
  não executado no repo), **Responsively App 2.0.0** via winget (instalado e aberto; MCP
  `@responsively/mcp` registrado em `.opencode/opencode.jsonc`).
- **Claude Smart**: backend Reflexio local OK (porta 8071) e pacote preparado, mas o **loader de
  hooks foi removido** do projeto porque cada ferramenta disparava uma janela do Git Bash
  (`hook_entry.sh` pós-tool) — popup reportado pelo dono. Reativar = rodar
  `npx claude-smart install --host opencode --backend local --provider opencode` de novo
  (aceitando os popups) ou patch posterior do spawn no Windows.
- **Gate final da rodada**: `npm run verify` **exit 0** (shared 32 · API 708 passed | 1 skipped ·
  raiz 125) e **E2E 25/25** após todas as mudanças de painel.
- Referências de arquitetura extraídas (Payload/Refine/Shadcn/TailAdmin/Framely/BlogCMS):
  `docs/REFERENCIAS-PAINEL-ADMIN.md`. (Documento removido depois, a pedido: referência virou código.)

## Rodada shadcn + hambúrguer + capturas (2026-12-11, sessão seguinte)

- **shadcn/ui copy-in no painel**: `cn` + `Button`/`Badge` (CVA + Slot) em
  `apps/admin/src/components/ui/`, traduzidos pros tokens táticos (raio 0, alvo 44px,
  `--success`/`--ring` com variante clara). Uso real: badges de prontidão/idade em
  Produtos; botões Atualizar/Cadastrar no Dashboard. `tsc` admin 0, testes admin 15/15,
  **build de produção do admin exit 0**.
- **Skills instaladas em `.agents/skills/`**: `ui-ux-pro-max`, `ui-ux-design-system`,
  `unslop`, `design-system-builder`, `magic-ui` (referência de padrões; MagicUI/HeroUI/
  Xtend **não** viraram dependência — decorativo/conflitante com a identidade).
- **Corridas de `.env`**: API agora carrega `apps/api/.env.local` → `.env` na subida
  (`src/load-env-local.ts`, teste 3/3). Resend continua sendo a única credencial de
  ambiente a manter; gateway se conecta pelo painel (genérico em destaque).
- **Fluido (`100svh` com fallback `100vh`)** em `.page-shell`, `.auth-shell` e shell/
  sidebar do painel. Hero da home e capas institucionais já eram `clamp()`/`svh`.
- **Hambúrguer mobile corrigido** (visto em 390/768 no Responsively): a gaveta era em
  fluxo e o AutoLayout media o header já inchado pelo menu aberto, encolhendo o painel
  no meio da tela. Agora é `fixed` sob o header sticky, rolagem própria
  (`overscroll-behavior: contain`), padding pro aviso de cookies, WhatsApp some com a
  gaveta aberta. Raízes internas `sem-categoria`/`demo-*` fora da navegação pública.
- **Capturas multi-device (Responsively MCP, executadas pelo agente)**: home, catálogo
  (109 produtos), PDP, login do painel, Dashboard e Produtos logados — sem overflow
  horizontal em 390/768/1440. Dica “passe o mouse” na PDP já some em `(hover: none)`
  (artefato do preview, que emula mouse).
- **MFA do localhost refeito**: reset auditado (`resetMfaForEmail`, só banco local) +
  setup concluído no preview; segredo/códigos novos em `.admin-local-recovery.txt`
  (ignorado). **MFA de produção não foi tocado** — quem gera é o dono.
- **Gate final**: `npm run verify` **exit 0** (API 711 passed | 1 skipped, raiz 125,
  4 typechecks) e **E2E 25/25 exit 0** após todas as mudanças desta rodada.
- Devs locais de 08:09 travaram (porta escutando, sem resposta) e foram religados;
  stack atual: API 4000 · loja 3000 · admin 3001 saudáveis.
- Pendente declarado: captura do painel **logado** foi obtida nesta rodada após o
  setup; nada de credencial de produção foi usado. Continua bloqueado só o que é do
  cliente: credenciais reais (gateway/Resend/Melhor Envio), export do catálogo antigo,
  regras comerciais finais, deploy/DNS.

## Camadas da reta final (2026-12-11, rodada das 4 camadas)

- **Camada 1 — Fundação**: zero TODO/stub real e zero link `href="#"` nos três apps;
  valores comerciais (PIX/parcelas/frete grátis) só via settings (grep `79900`/percentuais
  fixos: nenhum hardcoded); `bootstrap-prod` sem dados demo confirmado no código.
- **Camada 2 — Interface** (ui-ux-pro-max + unslop + web-design-guidelines +
  design-comercial-profissional): tabelas de **Produtos e Pedidos viram cartões
  empilhados ≤860px** (`admin-table--cards` + `data-label`, provado em captura 390px);
  ações com alvo mínimo 44px; foco visível conferido (auth da loja tem ring próprio).
- **Dashboard profissional (shadcn)**: `Card`/`CardHeader`/`CardTitle`/`CardDescription`/
  `CardContent` e `Skeleton` copiados pros tokens; 4 seções do Dashboard migradas
  (título vira `h2` do CardTitle, landmark `<section>` preservado), loading em Skeleton,
  “Tentar de novo” virou Button. Capturado desktop+mobile.
- **Sidebar com função**: contadores vivos do `/api/admin/dashboard` — pill em Pedidos
  (pendente+para separar), Estoque (RUPTURA, tom alerta, “99+”) e Contestações (tom
  aviso), contadores nos sub-passos de Pedidos e ponto na barra mobile. Rodapé/grupos
  conferidos em captura.
- **Camada 3 — Comercial/dados**: `/feed.xml`, `/robots.txt`, `/sitemap.xml` = 200;
  `/api/store/settings` é a fonte única ativa; Recebimentos capturado logado
  (Saúde das integrações + gateway personalizado no topo, desktop e mobile).
- **Camada 4 — Entrega**: `CHECKLIST-INTEGRACAO-CLIENTE.md` atualizado (peso 105,
  acesso do wp-admin como entrega do cliente, bootstrap-prod ≠ db:seed, MFA de produção
  gerado pelo dono, ledger 029 antes do migrate).
- **Gate das camadas**: `npm run verify` **exit 0** de novo sobre o código final
  (log `logs/verify-camadas.log`) e **E2E 25/25 exit 0** (`logs/e2e-camadas.log`).
  Stack local religada e saudável ao fim da rodada.

## Deploy de produção executado (2026-12-11)

- Pré-requisitos resolvidos: login na Vercel feito pelo dono (device code);
  **ledger de produção realinhado** com a connection string real (env pull →
  UPDATE → arquivo apagado): 029 checksum novo, 042/043 destrocados com
  checksums do código. Passo 039 (índice `products_brand_idx`) **pendente só
  no índice** — role de runtime não é dono da tabela `products`; não bloqueia
  (filtro de marca faz seq-scan em tabela pequena). Aplicar 1 linha no SQL
  Editor do Supabase quando conveniente.
- Deploys via CLI da raiz (Root Directory dos projetos): **API, loja e admin
  exit 0**, em produção e conferidos: `/health/detailed` healthy (db ok,
  gateways 2), loja `/` e `/feed.xml` 200, admin `/login` 200.
- Resend e Melhor Envio seguem com placeholder nas envs de produção (saúde em
  Falha/Degradado até o cliente plugar — degrada graciosa, sem quebrar).
- Árvore local segue com ~152 alterações não commitadas (deploy foi da árvore,
  não do git). Links `.vercel` locais refeitos; link da raiz restaurado p/ loja.

## Red-team local (2026-12-11, ataque ao próprio sistema)

Suíte temporária contra a API dev (apagada após o uso) + leitura dos caminhos críticos:

- **Preço/total adulterado**: carrinho e checkout ignoram campos de preço do cliente;
  checkout recalcula subtotal do banco, valida cupom contra o subtotal real, frete e
  PIX do settings (com clamp), total com piso 0. Produto de R$ 1.000,00 não vira R$ 100.
- **BUG encontrado e corrigido — cotação de frete**: `POST /api/shipping/quote`
  somava o `subtotalCents` do corpo ao subtotal real → subtotal forjado liberava
  “frete grátis” na cotação. O checkout recalcula (sem perda financeira), mas a
  cotação mentia. Fix: subtotal/peso só do banco, quantidade travada 1–999;
  reteste ao vivo: PAC R$ 14,90 com e sem subtotal forjado, idêntico.
- **Webhook forjado**: sandbox só existe em `NODE_ENV=test` (404 em dev/prod);
  MP sem registro local 404; adapters oficiais exigem assinatura HMAC (MP),
  Cielo confere merchant id+key, genérico confere HMAC (salvo se o lojista
  desligar a assinatura na config dele — opção consciente do painel).
  Sandbox NÃO está registrado em produção.
- **IDOR/auth**: pedido alheio = 404 (anon 401); rota admin com token de cliente
  = 401; mass assignment (`role` no registro) descartado pelo schema;
  cookie adulterado estilo JWT não passa; guest checkout com e-mail de conta
  com senha = 409 `guest_email_registered`.
- **Estoque/quantidade**: negativas, fracionárias e >999 = 400; checkout confere
  disponível por item dentro do fluxo transacional (suíte focada checkout+
  price-stock+payments-integrity: **104 testes verdes**). Corrida paralela ao vivo
  ficou inconclusiva (rate-limit de registro barrou os clientes de teste).
- **Injeção/XSS**: busca com `' OR 1=1 --` volta vazia (parametrizado);
  JSON-LD usa `dangerouslySetInnerHTML` só com `<` escapado p/ `\u003c`;
  avaliação nasce pendente e só aprovada aparece (React escapa o resto).
  Post de avaliação de teste levou 403 (regra de negócio) — nada armazenado.
- **Força bruta/DoS**: login do cliente limita (429 na 6ª tentativa no teste);
  cupom 20/min com bloqueio de 5 min (regra no código; 14 tentativas não atingiram);
  forgot-password com resposta genérica anti-enumeração + rate-limit;
  corpo limitado (~1MiB); cookie de carrinho = token aleatório de 128 bits httpOnly
  (sem assinatura — risco residual baixo, padrão de sessão).
- Checkout local sem gateway responde 503 `no_payment_gateway_enabled`
  (fail-closed: sem provedor, sem pedido pago grátis).
- Inconclusivos declarados: upload de imagem (rota admin, sem token local p/ o
  teste ao vivo — guardão por `adminGuard` no código) e corrida de estoque ao vivo.

## Blitz de melhorias + perfil do cliente + redeploy final (2026-12-11)

- **9 frentes de auditoria + 20 de melhoria** (subagentes em arquivos disjuntos),
  integradas e verificadas: checkout agrega variantes duplicadas, volume rechecados
  na tx, cupom estornado na recusa, PIX sobre base pós-cupom, locks ordenados;
  gateway genérico fail-closed (sem `disableWebhookSignature`, sem fallback de
  segredo p/ apiKey, métodos vazios = nenhum); webhook sem valor não aprova e
  assinatura NULL não autentica; estorno com reserva pendente (sem corrida);
  JWT do cliente revogável pós-reset (migration 045 + `passwordChangedAt`),
  pin HS256, CSRF de cliente via Origin, step-up no MFA, replay de TOTP atômico;
  boot fail-closed sem JWT forte, `/api/test` fora de produção, health sem erro cru,
  erros públicos/admin sanitizados, Lighthouse no repo.
- **Achado tardio importante**: a cotação de frete existia DUPLICADA no runtime cru
  serverless (`apps/api/index.ts`) com o mesmo bug do subtotal forjado — corrigida
  nos dois lugares e retestada em produção (PAC 1143 com e sem forja).
- **Cards de produto consolidados**: removida a duplicata home.css×layout.css
  (tags esticadas, marca sobreposta e foto inconsistente dos prints), foto
  `contain`, marca no rodapé da foto com ellipsis, tags compactas.
- **Foto + perfil público do cliente**: upload já existia (base64→512px, magic
  bytes); botão “Trocar foto” agora visível na Minha conta sem abrir edição.
  Novo `/cliente/[id]`: foto, primeiro nome, antiguidade, nº de avaliações e
  avaliações públicas com link — **compras nunca públicas** (só estatísticas).
  Autores de avaliação/pergunta linkam pro perfil com avatar (fallback iniciais).
- **Andamento do pedido fácil**: `OrderProgress` único (Recebido→Pagamento→
  Separação→Preparando→Enviado→Entregue; cancelado/disputa viram aviso) usado em
  Meus pedidos (compacto), no modal do pedido (completo) e no rastreio. Rastreio
  logado mostra atalho “Ver meus pedidos” dispensando código+e-mail; visitante
  segue com código+e-mail (necessário sem login).
- **Limpeza da árvore**: ~880 MB liberados (`.next`×2, `data-test`, `data-e2e`,
  snapshot `data-broken-20261210`, logs de 10/12, `.bak`s, `Reveal.tsx` morto,
  `output.txt`/`test-results.txt`, tsbuildinfo) + `.gitignore` completo.
  `docs/legacy-zero-dep/` e `scripts/patches/` ficam para decisão do dono.
- **Gate final**: `npm run verify` **exit 0** (API 745 testes na rodada dos
  subagentes; suítes focadas 138+104 verdes nas correções) e **E2E 25/25 exit 0**
  sobre a árvore final. Migration 045 + índice 039 aplicados em produção via
  `SET ROLE airsoft_ddl` (dono real das tabelas).
- **Redeploy final**: API, loja e admin exit 0 e conferidos — health healthy,
  home/feed/login 200, `/api/test` 404 em prod, perfil inexistente 404,
  CSP presente nos dois apps, cotação forjada corrigida em produção.
- **Lighthouse (produção, mobile)**: Performance **92**, Acessibilidade **100**,
  Best Practices **96**, SEO **100** (LCP 2,0s; TBT 300ms é o maior item).
  `minify` v2.25.0 e Jampack 0.35 instalados e verificados (Next já minifica no
  build; Jampack é para export estático — scripts quebrados removidos).
- Pendente só de terceiros: secret `OPENAI_KEY` do PR-Agent, deps do OpenReview
  (deploy + GitHub App) e os plugs do cliente (credenciais/catálogo/regras).
