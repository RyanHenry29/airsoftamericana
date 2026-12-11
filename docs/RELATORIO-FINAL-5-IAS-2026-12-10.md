# Relatório final consolidado — Airsoft Americana (2026-12-10)

> Documento de **entrega** para as 5 IAs que trabalham no repositório.
> Consolida a auditoria executada com navegador real contra a **produção**, as
> correções publicadas, o que continua bloqueado por terceiros e o que cada
> frente deve respeitar. Detalhe operacional por tela e por deploy:
> `docs/CHECKLIST_OPERACIONAL_LANCAMENTO.md`. Achados por frente:
> `docs/AUDITORIA.md`. Fronteiras entre IAs: `docs/SETORES-MAPA-2026-12-10.md`.

---

## 1. Resumo executivo

| Item | Estado |
|---|---|
| Loja, painel e API | **publicados e medidos em produção** (Chrome real) |
| Auditoria de interface | **21 telas do painel + 15 páginas da loja**, 0 erro de console, 0 tela quebrada, 0 imagem quebrada, 0 link vazio, 0 overflow em 375/768/1280 px |
| Defeitos corrigidos nesta frente | **10** (2 críticos de venda, 1 de infraestrutura) |
| Suíte | shared **32 passed** · API **632 passed / 1 skipped** (71 arquivos) · `tsc` limpo em `apps/api`, `apps/admin`, `apps/store` · builds store/admin **OK** |
| Produção | 310 produtos · 1 cliente (o titular) · 0 assinante de newsletter · 0 upload órfão |
| Bloqueios | **4 externos** (DNS, credencial de gateway, saldo de estoque, mídia) — nenhum é defeito de código |

A regra comercial que ainda podia gerar prejuízo — **desconto PIX anunciado ×
desconto PIX cobrado** — está **fechada e publicada** (item 3.9).

---

## 2. O que está no ar

| Projeto | Conta Vercel | URL | Último deploy |
|---|---|---|---|
| `airsoftamericana-api` | `airsoftamericana` (nova) | `https://airsoftamericana-api.vercel.app` | `C1EreiJgJAhx4EGR9CZiwRZV8Tbn` · READY |
| `airsoftamericana-api` | `ryanhenry29s-projects` (antiga) | `https://api.airsoftamericana.com.br` *(alias inerte até o DNS)* | `682UjRuYb8RW3ZESnWErb3oWpMoL` · READY |
| `airsoftamericana-admin` | `airsoftamericana` (nova) | `https://airsoftamericana-admin.vercel.app` | `BdZbaHdJ9LyRPqAmUfDgeHBjMxuP` · READY |
| `airsoftamericana-admin` | `ryanhenry29s-projects` (antiga) | `https://admin.airsoftamericana.com.br` *(alias inerte até o DNS)* | `9U6uCqztMZLVqVxYv1EXgAx2wDGN` · READY |
| `airsoftamericana` (loja) | `airsoftamericana` (nova) | `https://airsoftamericana.vercel.app` | READY (rodada anterior) |
| `airsoftamericana` (loja) | `ryanhenry29s-projects` (antiga) | `https://airsoftamericana.com.br` *(alias inerte até o DNS)* | READY (rodada anterior) |

`/healthz` responde **200** nas duas APIs.

**Publicar exige `--force`.** Sem ele a Vercel reaproveita o artefato cacheado e
o código novo **não entra no ar** (erro silencioso — já enganou esta frente).
Em projeto da conta antiga, `Project Settings could not be retrieved` se
resolve com `vercel link --yes --project <nome> --scope <team>` depois de
**remover** `.vercel/`; escrever `project.json` à mão não basta.

---

## 3. Defeitos corrigidos e publicados (10)

| # | Defeito | Gravidade | Como foi corrigido | Evidência no ar |
|---|---|---|---|---|
| 1 | **Preço 100× inflado** na lista de produtos do painel — centavos formatados como reais (`R$ 199,90` → `R$ 19.990,00`) | **crítica (venda)** | `(effective / 100).toLocaleString(...)` em `apps/admin/src/app/(panel)/products/page.tsx`; as outras 10 telas do painel já dividiam por 100 | lista mostra `R$ 1.390,00` (antes `R$ 139.000,00`) |
| 2 | **Desconto PIX com duas fontes** — vitrine anunciava 7%, checkout cobrava o do provedor (Mercado Pago **0%**, sandbox 5%) | **crítica (venda)** | fonte única em `system_settings.commercial.pix_discount_percent`; `gateway_configs` virou **espelho** com escrita nos dois sentidos; o checkout aplica o **anunciado** | "Dados da loja" = **7%**; "Recebimentos" = **7%** nos dois provedores; `PUT /api/admin/settings/commercial` → **200** nas duas APIs; `gateway_configs` = 7/7 no banco |
| 3 | **Banner hero não subia** — `POST /api/admin/banners` → **500** (colunas ausentes no banco de produção) | alta | `bannerCompat` (`apps/api/src/lib/banner-columns.ts`) alinha as colunas faltantes | upload 201 → criação 201 → remoção 200, medido em produção |
| 4 | **`audit_logs.entity_id` como `uuid` nas migrations** (produção e Drizzle usam `varchar(64)`) — salvar "Dados da loja" quebrava com **500** (`invalid input syntax for type uuid: "commercial"`) em qualquer banco criado por migrations | alta (infra) | migration **`037_audit_logs_texto`** (no fim da lista, sem editar passos antigos) alinhando `entity_id`, `before_json`, `after_json`, `action`, `entity` | teste de rota verde; `audit_logs` gravando `settings.updated` / `entity_id = commercial` em produção |
| 5 | **Vitrine sem "Avise-me"** para esgotado e home sem seção de esgotados | média | formulário no card e na PDP; seção "Esgotados — avise-me" na home | e-mail inválido → **400 `invalid_input`**; envio → "Você será avisado." |
| 6 | **Catálogo podia abrir vazio** por filtro de estoque padrão | média | filtro padrão sem restrição de estoque | 24 produtos na primeira página, 24/24 esgotados com badge |
| 7 | **Overflow horizontal de 43 px** no painel a 375 px (paginação sem quebra de linha) | média | `flex-wrap` + `min-w-0` em `/products` e `/inventory` | `docOverflow = 0` em 375/768/1280 |
| 8 | **Qualidade de imagem fora da allowlist** do Next 16 (`quality={82}`/`{85}` coagidos) | média | `apps/store/next.config.ts` → `qualities: [75, 82, 85, 90]` | build + todas as imagens da home carregando |
| 9 | **Botão "Ajuda" do painel** apontava para o WhatsApp do atendimento da loja | baixa | `https://wa.me/5511919443132` (programador); o WhatsApp público da loja segue `5519984504992` | conferido no DOM |
| 10 | **Rótulos do menu ambíguos** ("Banners" / "Homepage") | baixa | "Banners da home" e "Destaques da home" | conferido no DOM |

---

## 4. Fluxos reais medidos (com estorno do que foi criado)

| Fluxo | Resultado medido |
|---|---|
| Estoque | entrada de 1 un → saldo físico 1 → estorno → saldo 0 · 2 movimentos no histórico · resumo `onHand 0 / reserved 0 / outOfStock 566` |
| Cupom | criação 201 (`kind: "percentual"`) → validação com subtotal R$ 500 → **desconto 5000 centavos (10%)**, `valid: true` → remoção 200 |
| Banner | upload 201 → criação 201 → remoção 200 |
| Newsletter / "Avise-me" | envio → "Você será avisado." · e-mail inválido → **400 `invalid_input`** |
| Cadastro de produto | formulário real + **upload de foto** (preview WebP 82%, upload em `/api/admin/products/images/upload`) → produto publicado com preço **19990 centavos** (= R$ 199,90) e estoque 3 |
| Relatórios | "Exportar CSV" → `relatorio-2026-11-10-a-2026-12-09.csv`, `text/csv`, 67 linhas, separador `;`, BOM para Excel |
| Checkout | percorre as 10 etapas (gate 18+, termos versionados "Versão 1.0", frete por CEP no servidor com PAC/SEDEX/Entrega Local e prazos, desconto PIX) e **para honestamente** em "Nenhum gateway de pagamento está habilitado" — os 3 provedores no painel estão "SEM CREDENCIAIS" |
| PDP sem estoque | "Adicionar ao carrinho" e "Comprar agora" **desabilitados** quando o estoque é 0 (com carrinho limpo) |

---

## 5. Limpeza da produção (nada de teste ficou para trás)

| Item | Antes | Depois |
|---|---|---|
| Produtos | 311 (1 criado pela auditoria) | **310** |
| Clientes | 2 (1 "Cliente Auditoria") | **1** (só o titular) |
| Assinantes de newsletter | 2 | **0** |
| Uploads de imagem órfãos | 1 | **0** |
| Sessões de auditoria | 1 (criada para verificar as rotas admin) | **0** (revogada) |

A remoção foi feita por script com a conexão de runtime e **filtro explícito**
(`slug = 'produto-teste-auditoria-847742'`, e-mail `auditoria.checkout@…`,
upload UUID coletado antes, `user_agent = 'opencode-auditoria'`) — sem `DELETE`
massivo. A **senha do lojista não foi alterada** e nenhuma aba do navegador
ficou aberta.

---

## 6. Bloqueios que continuam (externos — não são defeito de código)

| Pendência | Situação medida | Quem resolve |
|---|---|---|
| **DNS do domínio** | apex `A 216.172.173.17` (Hostgator/WordPress legado) · `www` CNAME → apex · **sem** `TXT _vercel`; `admin.` e `api.` em **NXDOMAIN**. O alias Vercel está inerte: `airsoftamericana.com.br` ainda serve a loja legada (`h1 "Loja"`, 0 cards `.pcard-item`, sem "AVISE-ME") | lojista (Hostgator) — os valores TXT foram enviados |
| **Credencial de gateway** | os 3 provedores sem credencial; o checkout bloqueia com mensagem honesta, sem criar pedido/reserva | lojista (autorização financeira) |
| **Saldo real dos 310 produtos** | todos com estoque 0 — o catálogo aparece, mas nada pode ser comprado | lojista |
| **Mídia** | 631 URLs de `product_images` ainda servidas pelo host legado; o bucket `produtos` no Supabase não existe e a credencial de serviço está ausente | credencial de serviço + bucket |

Nada de DNS, credencial, saldo ou mídia foi alterado sem autorização.

---

## 7. Regras para as 5 IAs (o que não quebrar)

1. **Regra comercial tem uma fonte só.** Preço, frete grátis, desconto PIX,
   parcelamento e troca vêm do backend (`/api/store/settings` e equivalentes no
   admin). **Nunca** hardcode em componente — foi assim que o sistema antigo
   mostrava R$ 700 numa página e R$ 699 noutra.
   O desconto PIX agora tem **fonte única** (`system_settings.commercial`) e
   `gateway_configs.pixDiscountPercent` é **espelho**: se você criar um segundo
   lugar para desconto PIX, reintroduz o defeito corrigido.
2. **Migração só no fim.** `apps/api/src/db/migrate.ts` e
   `apps/api/src/db/schema.ts` são compartilhados: passo novo **no fim**
   (`037_*`+), nunca renumerar nem editar passos antigos. O passo
   `037_audit_logs_texto` desta frente alinha `audit_logs` com o schema e com
   produção — **não reverta**.
3. **`apps/api/src/routes/admin.ts` é alvo quente.** Alterações pequenas e
   pontuais são aceitáveis (registrar no mapa), mas prefira módulo novo em
   `routes/` para não colidir com a frente de logística.
4. **Suíte da API usa PGlite** — sempre aponte `AA_TEST_PGLITE_DIR` para um
   diretório temporário **exclusivo**; duas suítes vivas ao mesmo tempo
   corrompem o cluster local.
5. **Não commitar a árvore suja de outra frente.** Hoje há 36 arquivos
   modificados **não commitados** (incluindo esta frente) e **nada staged** —
   decisão do titular: o trabalho manual **não é commitado**. HEAD = `e51669f`.
6. **Produção é measured-only nesta etapa**: sem DDL, sem `confirmAndApply` da
   2ª passagem, sem mexer em `migration_ledger`, sem mexer em DNS, sem criar
   gateway real, sem reescrever URL de imagem antes do upload dos 765 arquivos.
7. **Teste em produção = cria e apaga.** Qualquer linha criada em produção
   (produto, cliente, estoque, cupom, upload, sessão) precisa de script de
   limpeza com filtro explícito e evidência de contagem antes/depois.

---

## 8. Onde está cada evidência

| Documento | Conteúdo |
|---|---|
| `docs/CHECKLIST_OPERACIONAL_LANCAMENTO.md` | registro operacional por rodada (deploy, tabela por tela, limpeza, gates, bloqueio de DNS) |
| `docs/AUDITORIA.md` | achados das rodadas de auditoria, com situação de cada um |
| `docs/SETORES-MAPA-2026-12-10.md` | quem é dono de quê entre as IAs + o fim de linha desta frente |
| `docs/migration/**` | pacote da migração 2A (apply bloqueado aguardando o titular) |
| `docs/API.md` | contrato de API |

### Anexo SMITH — mobile/tema/checkout (commits `0008607`…`88d782d`)

Frentes minhas nesta sessão, já commitadas localmente (ver §9 para o estado atual da árvore):

| Commit | O que entrou |
|---|---|
| `0008607` | Tema claro/escuro (loja + admin) com toggle e restauração pré-pintura; banner adaptativo (palco no formato real da arte, `contain` centrado + fundo borrado, upload sem recorte 21:9); checkout profissional (frete selecionável, pagamento com condições reais, resumo com itens/total, confirmação); carrinho com foto/estoque coerente; login em cartão; acentuação completa + migration `035_category_name_accents`; fonte Source Sans 3 |
| `17923f2` | WhatsApp flutuante (só com número configurado) + facetas por especificação no catálogo (`specKey`/`specValue`). A trustbar entrou aqui e **saiu** no commit seguinte, a pedido do lojista |
| `a8dde1c` | Reversão da trustbar + limpeza de script temporário |
| `14a9a7d` | Mobile: header em linha única, filtros recolhíveis no celular, barras fixas de total (checkout) e preço (PDP), alvos de toque ≥44px |
| `4f63cc8` | Mobile: carrinho em duas linhas (foto/info/total + quantidade embaixo — antes o título quebrava letra a letra a 375px), menu mobile em acordeão |
| `88d782d` | Admin mobile: shell colapsável (sidebar vira topo), tabelas contidas (`max-width:100%`), hint legível no tema claro |

Verificações feitas nesta frente: `npm run verify` verde na rodada do `0008607` (tsc ×4, shared 32/32, api 591/1 skipped, raiz 92/92), E2E `scripts\windows\e2e-full.cmd` **25/25** (`E2E_EXIT_CODE=0`), auditoria visual 375/768/1280/1920 nos dois temas com overflow 0, análise da GMT medida no Chrome real (hero ~2,63:1 full-width, trilho ~6s, trustbar, facetas com contagem, PDP com caixa de preço/frete/retirada) — comportamento reimplementado com código próprio, sem copiar arte/código de terceiros.

Pendências que **não** são desta frente: DNS `admin.`/`api.` (NXDOMAIN, valores na Hostgator), credenciais de gateway/Resend, saldo real dos produtos e mídia legada — detalhados na §6. Deploy/push desta frente: **não executado** nesta sessão; publicar exige `--force` na Vercel (ver §2) e, para o domínio próprio, o DNS do lojista.

### Anexo SMITH (2) — PGlite local abortando (2026-12-10)

O `dev:api` local (PGlite/WASM) passou a abortar **toda** query com
`Aborted(). Build with -sASSERTIONS for more info.` — atinge settings, home,
categorias, produto, carrinho e login, ou seja, é falha do motor local
(processo reiniciado no meio), **não** das rotas. Sintoma: o processo sobe,
o `/healthz` responde, mas qualquer SELECT morre. Cura conhecida: encerrar
**só** o listener da API (`:4000`) e subir de novo uma única vez (o lock em
`apps/api/data/.pglite.lock` bloqueia a segunda instância). **Não derrubei
processo nenhum** para não derrubar o trabalho das outras IAs. Em produção
(Postgres/Supabase) este sintoma não se aplica.

---

## 9. Estado do repositório no encerramento

- `HEAD` = `e51669f` (commits de outra frente — **não commitados** por esta).
- **36 arquivos modificados / não commitados**, nada staged, nenhuma branch
  criada por esta frente.
- **Atualização (sessão seguinte):** branch `docs/backlog-auditoria-2026-12-09`
  está **24 commits à frente** de `origin/docs/backlog-auditoria-2026-12-09`
  (0 atrás) — ou seja, o remoto **não** tem estes commits; push é decisão
  separada do titular. A árvore segue suja com trabalho de várias frentes
  (hero/tema, gateways, logística, migração 2A) — **não commitar a árvore
  alheia**; commitar por arquivo/setor. Este relatório é o único artefato
  novo desta atualização (append do anexo SMITH acima).
- Arquivos desta frente:
  `apps/api/src/services/checkout.ts`,
  `apps/api/src/services/checkout.test.ts`,
  `apps/api/src/routes/admin.ts`,
  `apps/api/src/routes/admin-pix-discount.test.ts` (novo),
  `apps/api/src/db/migrate.ts` (passo `037`),
  `apps/admin/src/app/(panel)/gateways/page.tsx`,
  `apps/admin/src/app/(panel)/products/page.tsx`,
  `apps/admin/src/app/(panel)/inventory/page.tsx`,
  `apps/store/next.config.ts`,
  `docs/AUDITORIA.md`, `docs/CHECKLIST_OPERACIONAL_LANCAMENTO.md`,
  `docs/SETORES-MAPA-2026-12-10.md`, este relatório.
