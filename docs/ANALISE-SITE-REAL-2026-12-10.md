# Análise do site real (airsoftamericana.com.br) vs nova versão

- **Data:** 2026-12-10 · **Método:** leitura no Browser (Chrome/OpenCode), somente observação — nenhuma compra, submissão de formulário ou interação com escrita no site real. Nenhum texto, imagem ou código foi copiado: abaixo estão apenas estrutura, funções e fatos operacionais observados.
- **Site real:** WordPress 7.1.5 + WooCommerce (crédito no rodapé). **Nova versão:** Next.js (loja) + Fastify (API) + Postgres/PGlite em `localhost:3000/4000`.

## 1. O que o site real é hoje

A raiz `/` não é uma home institucional: é o **arquivo da loja** (grade de produtos com ordenação e paginação — 12 por página, 26 páginas, **313 resultados**). O inventário é majoritariamente de **usados e seminovos** (a condição aparece no título dos anúncios; itens vendidos ficam “Fora de estoque” e sem botão de compra). O `<title>` leva a marca digitada como “Airsoft Ameriana”.

### Estrutura observada

- **Header:** busca, carrinho com total e quantidade, mega-menu por departamento:
  - Airsofts (pistolas a gás, pistolas elétricas, rifles elétricos, snipers)
  - Peças Internas (precisão e canos, gearbox, molas, peças sniper, motor, peças de pistola, graxas e silicones)
  - Peças Externas (flash hiders, adaptadores de rosca, handguard, zarelhos)
  - Equipamentos (coldres, bandoleiras, miras/red-dot/ACOG/scope, bipés, comunicação, grips, granadas, mochilas e hidratação, porta-carregadores)
  - Munição (BBs, magazines, gás, baterias e carregadores)
  - Proteção (bonés, capacetes, óculos, máscaras, shemagh, luvas, colete, joelheiras, calçados)
  - Vestuário (camisetas, combat shirt, bermuda, calças, gandola)
- **Listagem:** grade de produtos, ordenação (“mais recente” e outras), contador de resultados e paginação numerada. Sidebar ainda carrega widgets padrão de blog do WordPress (posts recentes, comentários, arquivos, meta) — resíduo de tema, sem função de loja.
- **PDP (itens vistos):** preço cheio sem PIX/parcelamento exibidos nas PDPs inspecionadas; descrição curta ou longa; “Fora de estoque” sem botão quando vendido; abas **Informação adicional** (peso/dimensões) e **Avaliações (0)**; seção de **produtos relacionados**; categoria indicada no miolo.
- **Carrinho/checkout:** padrão WooCommerce (carrinho mostra total/qtd no header; `/finalizar-compra/` com carrinho vazio redireciona para `/carrinho/`). PIX não estava visível na tela de carrinho observada.
- **Rodapé:** lista de categorias, links Sobre/Loja/Contato, endereço físico em Americana/SP (Rua Celinda Antônia Quaino Santa Rosa, 157 — Jardim Luciane, CEP 13477-225), telefone (19) 98450-4992 e e-mail contato@airsoftamericana.com.br — **todos conferem com os settings da nova versão**. Política de privacidade = modelo padrão do WordPress (seções genéricas de comentários/mídia/cookies), não uma política LGPD sob medida.

## 2. Comparação ponto a ponto

| Área | Site real (WooCommerce) | Nova versão (nossa) | Leitura |
|---|---|---|---|
| Plataforma | WordPress + WooCommerce | Next.js + Fastify + Postgres | Decisão do projeto; nossa stack já provou paridade funcional nas áreas abaixo |
| Home | Grade crua da loja | Hero + “Seleção da loja” + “Novidades” (seções CMS extensíveis) | os campos `departments/brands/bestsellers/sale` já vêm da API; faltam **conteúdo/seções no admin**, não código |
| Departamentos | Mega-menu com 7 deptos e ~35 subcategorias | Header com strip de categorias semeadas DEMO | **P0:** importar a taxonomia real (nomes acima) para categorias da nova base |
| Catálogo | 313 anúncios reais (usados) | 3 produtos DEMO | **P0:** migração de dados via importador já construído (ciclo 2A aprovado) — fotos/descrições dos 313 |
| Preço/condições | Preço cheio; PIX/parcelas não exibidos nas PDPs vistas | PIX −%, parcelamento e boleto calculados dos settings (fonte única) | Nossa exibição é superior, **mas a regra vigente no gateway atual precisa ser confirmada com o lojista** (P0 de negócio, não de código) |
| Estoque/usados | Vendido = fora de estoque sem botão; condição no título | Campo `condicao`, selos novo/usado/seminovo, “Avise-me” com captura de e-mail | Alinhado e melhor (captura demanda do vendido) |
| PDP relacionados | Automático por categoria | Curado (`related_products`) — **fallback por categoria implementado nesta análise** | Paridade restaurada; curadoria continua disponível no admin |
| Avaliações | Aba presente (0 avaliações) | Não existe | **P2:** só com reviews reais de clientes; nunca inventar |
| 18+ | Não evidenciado nas PDPs inspecionadas | Gate real: checkbox no checkout quando o item é restrito (+ flag 18+ no card/PDP) | Nossa versão superior e conforme a skill do projeto |
| Checkout | Padrão WooCommerce | Termos versionados com registro, resumo recalculado no servidor, métodos dos settings | Nossa versão superior (antifraude/volumetria do escopo) |
| Políticas | Template genérico do WordPress | Privacidade/termos/frete/trocas próprios | Nossa versão superior |
| Marca | Título com “Ameriana” (typo) | “Airsoft Americana” correto em title/OG | Corrigido por construção |
| Carrinho | Total/qtd no header | Header com contador + página com skeleton, cupom e totais do servidor | Paridade |

## 3. Gaps priorizados

- **P0 — Dados:** migrar os 313 produtos reais (nome, preço, condição, categoria, fotos) e a taxonomia de 7 departamentos/~35 subcategorias para a nova base. Sem isso a nova versão é só o motor, não a loja.
- **P0 — Regra comercial vigente:** confirmar com o lojista as condições reais hoje (PIX com desconto? parcelamento com/sem juros? frete grátis a partir de quê?) no gateway do WooCommerce atual. Os settings atuais (PIX 7%, 3× sem juros, frete grátis ≥ R$ 799,00) vieram do site anterior (TiendaNube) documentado no inventário — precisam de reconfirmação antes de produção.
- **P1 — Home por CMS:** popular seções de Departamentos, Marcas, Mais vendidos e Promoções no admin (a API e a home já suportam; hoje só há 2 seções semeadas).
- **P1 — SEO da raiz:** URLs reais `/produto/<slug>/` e `/categoria-produto/...` têm histórico/indexação; planejar redirects dos slugs atuais para os novos na virada (o projeto já tem redirects de legado — incluir os padrões WooCommerce).
- **P2 — Avaliações:** decidir se entram; se entrarem, somente avaliações reais de pedidos entregues.

## 4. Correção aplicada durante esta análise

A PDP da nova versão exibia “Produtos relacionados” apenas com relação curada no admin (tabela vazia no seed → seção sumia). A rota `GET /api/store/products/:slug` ganhou **fallback automático pela mesma categoria** (exclui o próprio produto, máx. 4, já no formato completo de vitrine) — espelhando o comportamento do site real sem perder a curadoria manual. Evidência: API devolve 2 relacionados para o produto demo; seção visível na PDP; testes de catálogo da API 16/16 e typecheck zerados.

## 5. Conclusão

O site real é um WooCommerce enxuto de usados com 313 anúncios — funcionalmente simples, com resíduo de tema (widgets, typo no título, política padrão). A nova versão já o supera em home comercial, regras de preço/PIX/parcela, gate 18+, políticas próprias, estoque com captura de demanda e todo o módulo administrativo (estoque/volumetria/antifraude). O que separa as duas hoje **não é código: é dado** — catálogo/taxonomia reais para migrar e regra comercial vigente para reconfirmar com o lojista.
