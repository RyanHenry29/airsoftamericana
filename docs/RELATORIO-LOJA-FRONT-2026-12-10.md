# Relatório único — setor Loja (front)

**Atualizado:** 10/12/2026 · **Setor:** `apps/store` (hero, rodapé, tema claro, contraste, header, UI) · **Produção:** `https://airsoftamericana.vercel.app`

Fonte de continuação do setor. Quem pegar a loja (front) lê isto antes de mexer. Nada foi commitado — tudo vive no working tree da raiz.

---

## 1. Fronteira do setor

| Worktree / IA | Setor | Não tocar |
|---|---|---|
| **esta sessão (raiz)** | `apps/store` — hero, rodapé/régua, tema claro, header, contraste, UI | — |
| `aa-b2` | API: pagamentos, webhook, chargeback | `apps/api/src/services/payments/**`, `checkout.ts` |
| `admin-ai-413` | assistente IA do admin | `apps/admin/**/assistant/**` |
| `aa-redirect-search` | busca (tokenização de slug) | `apps/store/src/app/busca/**`, normalização de query |
| `wt-pr3` | performance da API | `apps/api` perf/cache |
| `aa-import-iso` | import do catálogo legado | `scripts/`, catálogo importado |

`apps/admin/(panel)/gateways/**` está sendo escrito por outra IA agora. Não commitar, não formatar, não rodar lint global em `apps/admin`.

---

## 2. Entregue e em produção

### 2.1 Hero desktop — arte inteira, sem faixas
- Altura derivada da proporção real da arte via `--hero-stage-h`; `object-fit: contain` quando a proporção sai do clamp `0.75–3`.
- Medido em produção: 2123×809 → razão **2.62**, igual à arte 2032×774. Sem borda/faixa.
- Banner do CMS `fa6c96c7-ef4e-4cbd-b7d8-508cd85076ec` (WebP 2032×774, 129 KB). Texto vem de `title`/`subtitle`/`ctaLabel`/`link` — zero hardcode.

### 2.2 Hero mobile — 4:5 full-bleed
- `cover`, `object-position: 68% 50%` (era 62%, sobrava faixa branca à esquerda).
- Campanha sobreposta com degradê; `H1` em `sr-only`. `.hero-carousel--art-only` desliga o overlay quando há arte vertical própria.
- Medido: 390×488 (4:5).

### 2.3 Régua de pagamentos
- `components/PaymentMarks.tsx`: 7 marcas em SVG/CSS próprio — Visa, Mastercard, Amex, Elo, Hipercard, Boleto, Pix.
- Tiles claros 76×40; Amex em tile azul `#2e77bc` com wordmark branca (estava branco sobre branco).
- Produção: 7 tiles, 575 px (desktop) / 358×86 (mobile).
- Cookie banner × régua: `html:not(.aa-cookie-dismissed) .footer` e `.wa-float` desviam da altura **medida** do aviso (`--cookie-h`, publicada por `ResizeObserver` no `CookieConsent.tsx`), não de um chute fixo. Medido: 390 → 155 px (rodapé 171, WhatsApp y=621, sem sobreposição); 768/1440 → 85 px (rodapé 101). Ao dispensar, a var sai e o WhatsApp volta a `bottom: 16px`.

### 2.4 Tema claro — camada única
- `apps/store/src/app/css/theme-light.css` (143 linhas), importado **por último** em `layout.tsx`. Toda correção de claro entra lá.
- Cobre cards, catálogo/filtros, PDP, carrinho, checkout, conta, modais, quick view, sugestões, mega menu, páginas institucionais, 404.
- `text-white*` trocado por tokens em `frete`, `privacidade`, `termos`.
- Probe de contraste (WCAG AA) em 19 rotas × 390/1440 × light/dark. Restos: só falsos positivos do probe (`.pcard-brand` e `.gallery__zoomhint` têm fundo preto translúcido `rgb(0 0 0 / .72)` que o script lia como branco; `oklab(... / alpha)` também). Os itens realmente fracos foram corrigidos:
  - `.pdp__flag` (chip "NOVO / 18+ / SEM ESTOQUE / SKU"): o `layout.css:1206` pintava `background: #0a0c0a` — tile preto do tema escuro. No claro o texto ficava preto-sobre-preto (2,6:1). Agora `#eef0ea` / borda `#c7cdbf` / texto `#3d443a` → **8,77**; `is-ok` **6,76**; `is-out` **5,63**.
  - `.notfound__num`: 3,03 → `#6f7a68` em `theme-light.css` → **4,51** (escuro já era 6,31).
  - Vermelho de estado no escuro: `#dc2626` → `#ef4444` em `.pdp__flag.is-out`, `.pdp__nostock`, `.buy__stock.is-out` (4,06 → **5,22**; nos chips e 4,95 no aviso de sem estoque). `layout.css` e `pdp.css` tinham a mesma regra duplicada — as duas alinhadas.

### 2.5 Persistência do tema (hidratação)
- Bug: escolhia claro, navegava, voltava ao escuro (React reconciliando `<html>`).
- `components/ThemeSync.tsx` restaura `data-theme` do `localStorage` (`aa-theme`) a cada rota; montado em `layout.tsx`.
- Produção: `data-theme=light` já no primeiro paint e mantido após 2.5 s.

### 2.6 Header compacto no celular (novo)
- Antes: header `sticky` de **192 px** (topbar 36 + main 154) num viewport de 844 px — 23% da tela presos.
- Agora: passados 160 px de scroll entra `.is-compact` → emblema (sem texto), busca recolhida, conta, carrinho e hambúrguer numa linha: **75 px** de CSS.
- A busca volta como painel sobreposto pelo botão de lupa (`aria-expanded`, `aria-controls=site-search`), com backdrop, foco automático, fecha no Escape / clique fora / navegação / scroll de volta ao topo.
- Desktop e tablet >900 px: nada muda.

### 2.7 Redirects das URLs antigas do WordPress (novo)
`apps/store/next.config.ts`, 308:
- `/produto/:slug` e `/produto/:slug/` → `/:slug` (as 313 URLs antigas de produto param de dar 404);
- `/politica-de-privacidade[/]` → `/privacidade`;
- `/minha-conta[/]` → `/conta`;
- `/contato[/]` → `/atendimento`;
- `/pagina-exemplo[/]` → `/`.
- Verificado em produção: `/produto/mira-olografica-551-black-armadillo/` cai em `/[slug]` com título correto; `/produto/nao-existe-xyz/` segue 404 (slug inexistente não vira página fantasma).

### 2.8 Breadcrumb da busca (novo)
- O markup usa `.breadcrumbs`, mas só existia CSS para `.crumbs` → a trilha saía como links nus.
- Regra nova em `catalog.css`: mono, uppercase, 11.52 px, gap 6.4 px, alvo de 24 px, chevron neutro, atual em peso 500.

### 2.9 Alvos de toque
- `.footer__contact-row` ganhou `min-height: 24px` (estava 23 px, abaixo do mínimo WCAG 2.5.8).

### 2.10 Galeria da PDP no toque (novo)
- Bug: no celular o tap disparava `mouseenter` (zoom on) + `click` (zoom off) no mesmo gesto — a imagem nunca ampliava.
- `canHover()` (`matchMedia("(hover: hover)")`) separa os caminhos: com mouse, hover amplia e move a origem; no toque, o tap alterna `is-zoom`.
- Dois hints no DOM, trocados por `@media (hover: none)`: "Passe o mouse para ampliar" × "Toque para ampliar" (antes o celular lia "passe o mouse").
- Validado em produção 390: tap → `gallery__img is-zoom`, segundo tap → volta.

### 2.11 Visitante em `/conta` (novo)
- O casco mostrava `?` e `!` como avatar nos estados sem sessão / falha — parecia erro de carregamento.
- Sem sessão: ícone `User` (lucide) em `.conta-avatar--guest` (`--secondary` fundo, `--dim` cor; no claro `--surface`). Medido em produção 390/1440: `svg: true`, texto vazio.

---

## 3. Evidência (produção, pós-deploy)

| Item | Medida | Resultado |
|---|---|---|
| Hero desktop | 2123×809, razão 2.62 | ✅ arte inteira |
| Hero mobile | 390×488 | ✅ 4:5 |
| Tema claro | `data-theme=light` após navegação | ✅ persiste |
| Card no claro | fundo `#fff`, título `#171a17` | ✅ contraste ok |
| Overflow horizontal | `scrollWidth ≤ innerWidth` | ✅ 0 em 20 rotas × 3 larguras |
| Régua | 7 tiles, 575 px / 358×86 | ✅ |
| Header mobile compacto | 192 → 75 px CSS | ✅ |
| Painel de busca | abre em y=74, 87 px, foco no input, 6 sugestões | ✅ |
| Redirect legado | `/produto/<slug>/` → `/[slug]` | ✅ |
| Cards PDP | 14 produtos desktop + 8 mobile, 0 imagem quebrada | ✅ |
| Rotas estáticas (20) | 390/768/1440, 0 quebra, 0 overflow | ✅ |
| Busca | 6 sugestões, 19 resultados para "glock" | ✅ |
| Filtro/ordenação/paginação | marca → 8 itens; `price_asc` 5→20; página 2 muda | ✅ |
| Menu mobile | accordion, 6 categorias, scroll interno, fecha | ✅ |
| Newsletter | `POST /api/newsletter` inválido → 400 `invalid_input` | ✅ |
| Formulários | `/entrar`, `/cadastro`, `/rastreamento`, `/atendimento` mostram orientação | ✅ |
| Rodapé | 0 link vazio, 1 form, 7 tiles | ✅ |
| Chips da PDP | claro 8,77 / 6,76 / 5,63 · escuro 11,99 / 6,17 / 5,22 | ✅ |
| 404 | `#6f7a68` no claro → 4,51 (era 3,03) | ✅ |
| Cookie × WhatsApp | 390/768/1440 sem sobreposição; `--cookie-h` 155/85/85 | ✅ |
| Galeria no toque | tap alterna zoom; hint correto por ponteiro | ✅ |
| Avatar visitante | ícone `User`, sem `?` | ✅ |
| Admin login | 390/768/1024/1920, inputs 48 px, submit 342×48, 0 alvo < 32 px | ✅ |
| `tsc` | `apps/store` e `apps/admin` | ✅ exit 0 |

Imagens não podem ser inspecionadas visualmente nesta sessão (o modelo não lê screenshot). Toda a validação é por medida de DOM — vale manter esse método.

---

## 4. Fila aberta

1. **Fluxo de compra completo** — impossível validar: 566 variantes com `physical: 0` / `available: 0` em produção. O botão vira "AVISE-ME" e o carrinho fica vazio. Precisa decisão de estoque antes de testar add-to-cart → checkout.
   - O que já dá para validar: reserva/carrinho com item injetado manualmente, cálculo de frete por CEP, cupom, etapas do checkout até o gateway.
2. **Gateway de pagamento** — nenhum habilitado; checkout para na seleção.
3. **Smoke admin** em 390/768/1024/1920 (hero não se aplica): navegação "Recebimentos/Contestações", botão **Ajuda → `wa.me/5511919443132`** (confirmado no código, falta medir em produção).
4. **Revisar sitemap/robots** da loja nova (o sitemap servido hoje é o do WP em `.com.br`).
5. ~~Reavaliar `.notfound__num`~~ — resolvido: `#6f7a68` → 4,51 no claro.

---

## 5. Bloqueios externos

| Bloqueio | Detalhe | Quem resolve |
|---|---|---|
| DNS `.com.br` | TXT `_vercel` ausente na HostGator; apex A `216.172.173.17`, NS `ns454/ns455.hostgator.com.br`. Só mover domínios depois da verificação; apagar depois `prj_MLk5KPuaIh5shK0cNZum69oXpl13`, `prj_qdcrPg8o4hA4UbIVVCO7rnOgcYOu`, `prj_9Sugoxxzib3WdiDaXnOFJ8jth4IO`. | Kai / HostGator |
| `RESEND_API_KEY`, `GROQ_API_KEY` | não decifram no ambiente | Kai (colar) |
| Gateway | sem credenciais | Kai + `aa-b2` |
| Estoque | 566 variantes zeradas | decisão de negócio |

---

## 6. Regras do setor

- Nenhum valor comercial hardcoded. Frete grátis, desconto PIX, parcelamento e troca vêm de `/api/store/settings`.
- Zero dado inventado, gradiente decorativo, card genérico, botão sem ação, link `#`.
- Dinheiro em centavos; preço/desconto/frete/total recalculados no servidor.
- Antes de fechar mudança: `npx tsc --noEmit -p apps/store` e `npm test`.
- Deploy: copiar `C:\Users\Henryxin7\AppData\Local\Temp\opencode\link-new-loja.json` para `.vercel/project.json` **antes** de `vc deploy --prod`. Sem isso o deploy cai no projeto errado.
- Não commitar o trabalho manual.

---

## 7. Arquivos tocados nesta sessão

```
M  apps/store/next.config.ts                      (redirects legados)
M  apps/store/src/app/components/Header.tsx       (header compacto + painel de busca)
M  apps/store/src/app/components/HeroCarousel.tsx
M  apps/store/src/app/components/PaymentMarks.tsx
M  apps/store/src/app/components/CookieConsent.tsx (publica --cookie-h medido)
M  apps/store/src/app/[slug]/Gallery.tsx          (canHover, zoom por toque, dois hints)
M  apps/store/src/app/conta/ContaShell.tsx        (avatar de visitante = ícone User)
M  apps/store/src/app/css/home.css
M  apps/store/src/app/css/layout.css              (chips, vermelho de estado, avatar guest)
M  apps/store/src/app/css/pdp.css                 (chips, aviso sem estoque, hints da galeria)
M  apps/store/src/app/css/catalog.css             (breadcrumbs)
M  apps/store/src/app/css/responsive.css          (compacto ≤900)
M  apps/store/src/app/css/theme-light.css         (chips PDP, 404; camada do claro)
M  apps/store/src/app/globals.css                 (--cookie-h no rodapé e no WhatsApp)
M  apps/store/src/app/layout.tsx
M  apps/store/src/app/page.tsx
M  apps/store/src/app/frete/page.tsx
M  apps/store/src/app/privacidade/page.tsx
M  apps/store/src/app/termos/page.tsx
?? apps/store/src/app/components/ThemeSync.tsx
```

`apps/admin/**` modificado no working tree **não é desta sessão**.
