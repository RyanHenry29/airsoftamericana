# Regras de E-commerce — Airsoft Americana

Referência de qualidade: GM Tático (gmtatico.com.br) · Versão de 10/12/2026

## Como usar este documento

• Cada regra tem um ID (ex.: CAT-03) e uma prioridade: P0 = obrigatório antes de vender; P1 = necessário para parecer uma loja profissional; P2 = diferencial.
• Salve no repositório como docs/REGRAS-ECOMMERCE.md e cite os IDs nos prompts do OpenCode (ex.: "implemente CHK-04 e CHK-10").
• Itens legais e fiscais (seção 16) devem ser validados com contador e advogado. Este documento organiza o que verificar, não substitui a orientação deles.
• Regra de ouro: o admin é a fonte única da verdade; a loja pública apenas exibe o que o admin validou.

## 1. Diagnóstico: GM Tático × Airsoft Americana hoje

Baseado na leitura automática das páginas públicas das duas lojas em 10/12/2026. Pode não capturar o que só carrega por JavaScript; confirme olhando as telas.

| Tema | GM Tático | Airsoft Americana | Regras |
|---|---|---|---|
| Plataforma | Nuvemshop (plataforma pronta, com as regras de e-commerce embutidas) | Sistema próprio: cada regra precisa ser construída | todas |
| Faixa de benefícios | Frete grátis, 12x sem juros (parcela mínima R$ 90), 7% no PIX, trocas e devoluções | Não identificada na leitura | CON-02 |
| Parcelamento | até 12x sem juros | 3x sem juros | PRE-03 |
| Desconto PIX | 7% | 7% | PRE-02 |
| Selos no card | "% OFF", "Frete grátis", parcelas | Preço de/por e PIX; sem selo de % | PRE-01 |
| Estoque na vitrine | Produtos com "Comprar" | Quase todos os produtos da home aparecem como Esgotado | EST-03, EST-04 |
| Nomes de produtos | Limpos | Alguns com códigos HTML visíveis (ex.: &#8243;) | CAT-03 |
| Imagens | Hospedadas na própria plataforma | Várias ainda apontam para o site antigo (airsoftamericana.com.br/wploja20) | CAT-04 |
| Banners | Carrossel real | A leitura mostrou um banner "TESTE"; garantir que nenhum banner de teste fique ativo | PRI-06 |
| Newsletter | 5% de desconto na 1ª compra | Cadastro sem incentivo | PRE-06, CON-07 |
| Guia para iniciantes | "Novo no airsoft?" em destaque | Há "Guias" no menu | CON-06 |
| Páginas institucionais | Trocas/garantias, FAQ, condições de frete, atendimento, como comprar, rastrear pedido, trabalhe conosco | "Perguntas frequentes" aponta para a busca; "Trocas..." e "Termos de compra" apontam para a mesma página | CON-04, POS-06 |
| Aviso 18+ | Frase explícita de venda exclusiva para maiores de 18 anos e uso conforme a legislação | Aviso curto no rodapé | LEG-01 |
| Horário no rodapé | Informado | Informado; confirmar se é o horário oficial | CON-03 |

## 2. Princípios

• PRI-01 · P0 Preço, estoque, frete, desconto PIX, parcelas e horários vêm do admin (Configurações). Nada fixo no código da loja.
• PRI-02 · P0 O servidor calcula tudo: preço, desconto, frete, total e "pago". O navegador só exibe.
• PRI-03 · P0 Dinheiro sempre em centavos (inteiro). Regra de arredondamento definida (resto da parcela vai na 1ª).
• PRI-04 · P0 Toda tela tem os 4 estados: carregando, vazio, erro e sucesso.
• PRI-05 · P0 Toda ação sensível gera registro de auditoria (quem, quando, antes e depois).
• PRI-06 · P1 Nenhum dado de teste em produção: banners, produtos, cupons, usuários.
• PRI-07 · P1 Textos em português claro, sem jargão, para quem opera e para quem compra.

## 3. Catálogo e produto (CAT)

• CAT-01 · P0 Para publicar, o produto precisa de: nome, SKU único, preço, categoria, marca (quando houver), foto principal, descrição, peso e dimensões, estoque, regra de idade e condição (novo, seminovo ou usado).
• CAT-02 · P0 O status "pronto para venda" é calculado pelo sistema. Produto incompleto não aparece na loja nem entra no carrinho.
• CAT-03 · P0 Nomes sem códigos HTML (&#8243; vira ", &#8217; vira ', &#038; vira &). Corrigir na importação e nos dados já gravados. Padrão de nome: TIPO + MODELO + MARCA.
• CAT-04 · P0 Imagens hospedadas no armazenamento da própria loja (não no site antigo), em WebP, com pelo menos 1000 px no lado maior. Texto alternativo automático com o nome do produto.
• CAT-05 · P1 Galeria com 3 ou mais fotos, zoom e vídeo opcional.
• CAT-06 · P1 Variações (tamanho, cor, calibre) com SKU, preço e estoque próprios; seletor no card (compra rápida) e na página do produto.
• CAT-07 · P1 Ficha técnica por tipo de produto. Airsoft: sistema (AEG, GBBR, HTA, Spring, AEP), energia (joules/FPS), calibre, bateria, material. Vestuário: tabela de medidas.
• CAT-08 · P1 "O que vem na caixa", garantia e origem do produto.
• CAT-09 · P1 Seminovo e usado: unidade única, estado de conservação, fotos reais, selo visível e garantia informada.
• CAT-10 · P1 Categorias em árvore (até 3 níveis) e navegação "por sistema de tiro", como no GM Tático.
• CAT-11 · P1 Página por marca; só marcas com produtos ativos aparecem no menu.
• CAT-12 · P0 Marca de 18+ por produto, herdada da categoria. Mudar a regra mostra antes quais produtos serão afetados.
• CAT-13 · P1 Arquivar em vez de excluir (preserva pedidos e URLs). URL antiga redireciona (301) para a substituta.
• CAT-14 · P2 Kits/combos e "compre junto".

## 4. Preço, promoção e cupom (PRE)

• PRE-01 · P0 Exibir sempre: preço de/por quando houver promoção, selo "% OFF", preço no PIX e parcelamento, no card e na página.
• PRE-02 · P0 Desconto PIX configurável (hoje 7%). Definir e documentar se incide sobre o frete (recomendado: não).
• PRE-03 · P0 Parcelamento configurável: máximo de parcelas, parcela mínima e "sem juros". Só prometer sem juros depois de conferir a taxa do gateway e quem a absorve.
• PRE-04 · P0 Promoção com início e fim, fuso America/Sao_Paulo. Preço promocional nunca acima do normal.
• PRE-05 · P0 Cupom com: tipo (%, valor fixo, frete grátis), pedido mínimo, limite total e por cliente, validade, restrição por categoria/marca/produto e regra de acúmulo com PIX e promoção. Aplicação com trava transacional (sem uso acima do limite em compras simultâneas).
• PRE-06 · P1 Cupom de primeira compra via newsletter (ex.: 5%), uso único por CPF e e-mail.
• PRE-07 · P1 Regra de frete grátis única e visível (valor mínimo, regiões, se conta após descontos). Barra "faltam R$ X para frete grátis" no carrinho.
• PRE-08 · P0 O pedido guarda o valor de preço, desconto e frete do momento da compra (snapshot).
• PRE-09 · P1 Alerta no admin se o preço ficar abaixo do custo mais a margem mínima.

## 5. Estoque (EST)

• EST-01 · P0 Saldo disponível = em mãos − reservado. Pedido pago reserva; envio dá baixa; cancelamento libera.
• EST-02 · P0 Nunca vender acima do saldo, inclusive com duas compras ao mesmo tempo (trava transacional).
• EST-03 · P0 Produto esgotado não mostra "Comprar"; mostra "Avise-me quando chegar". Disponibilidade revalidada no carrinho e no checkout.
• EST-04 · P0 Alerta de estoque baixo por produto (ponto de reposição), com critério claro e lista clicável. Produtos inativos não entram no alerta.
• EST-05 · P1 Reserva no checkout por tempo limitado (ex.: 15 min no cartão; até o vencimento no PIX e boleto).
• EST-06 · P1 Todo ajuste manual exige motivo e fica no histórico do produto.
• EST-07 · P1 Importação CSV com modos "só estoque" e "só preço", prévia antes/depois e desfazer por lote.
• EST-08 · P2 Contagem de inventário e relatório de estoque parado.

Atenção: a home pública mostra quase tudo como "Esgotado". Antes de abrir ao público, conferir se o estoque foi importado corretamente.

## 6. Navegação e busca (NAV)

• NAV-01 · P1 Menu com subcategorias (como o GM Tático) e atalho "Novo no airsoft? Comece aqui".
• NAV-02 · P1 Busca com sugestões ao digitar, tolerância a erros de digitação e busca por SKU, marca e termos como "AEG" e "red dot".
• NAV-03 · P1 Listagem com filtros (marca, faixa de preço, categoria, disponibilidade, condição, sistema de tiro), ordenação, paginação e contador de resultados.
• NAV-04 · P1 Migalhas de pão (breadcrumb) em categorias e produtos.
• NAV-05 · P1 Busca sem resultado sugere categorias e mais vendidos; termos pesquisados ficam registrados no admin.
• NAV-06 · P2 Comparador de produtos.

## 7. Página de produto (PDP)

• PDP-01 · P0 Preço, PIX, parcelas, disponibilidade, botão Comprar e selo 18+.
• PDP-02 · P0 Cálculo de frete por CEP na própria página.
• PDP-03 · P1 Galeria, descrição, ficha técnica, garantia e resumo das políticas de troca e envio.
• PDP-04 · P1 Avaliações somente de quem comprou, com moderação.
• PDP-05 · P1 Produtos relacionados.
• PDP-06 · P1 Botão de WhatsApp "tirar dúvida sobre este produto" com nome e link já preenchidos.
• PDP-07 · P1 Dados estruturados schema.org/Product (preço, disponibilidade, marca, avaliações).
• PDP-08 · P2 Perguntas e respostas públicas, moderadas.

## 8. Carrinho (CAR)

• CAR-01 · P0 Mini-carrinho ao adicionar ("Adicionado ao carrinho") e página de carrinho completa.
• CAR-02 · P0 Alterar quantidade e remover itens; quantidade limitada ao estoque.
• CAR-03 · P0 Preço e estoque revalidados a cada abertura; avisar o cliente do que mudou.
• CAR-04 · P0 Frete por CEP e campo de cupom no carrinho.
• CAR-05 · P1 Carrinho que persiste (conta) e é recuperável (cookie).
• CAR-06 · P1 Carrinho abandonado: e-mail após 1 h e 24 h, apenas com consentimento, com link para retomar.
• CAR-07 · P1 Barra de progresso do frete grátis.

## 9. Checkout (CHK)

• CHK-01 · P0 Compra como visitante ou com conta, com o mínimo de campos.
• CHK-02 · P0 Etapas: identificação, endereço e entrega, pagamento, revisão. Resumo do pedido sempre visível.
• CHK-03 · P0 Validação em tempo real de CPF, e-mail, telefone e CEP (endereço preenchido automaticamente pelo CEP).
• CHK-04 · P0 Verificação de 18+: data de nascimento e declaração. Recusar menores. Registrar o aceite com data e IP.
• CHK-05 · P0 Sem gateway ativo, o checkout mostra "pagamento indisponível" e não cria pedido.
• CHK-06 · P0 PIX com QR code, copia e cola, prazo de expiração e tela que atualiza sozinha quando o pagamento cai.
• CHK-07 · P0 Cartão tokenizado no navegador (o número nunca passa pelo servidor), com parcelas e 3DS quando exigido.
• CHK-08 · P1 Boleto com vencimento configurável e 2ª via por e-mail.
• CHK-09 · P0 Página de confirmação e e-mail com número do pedido, itens, endereço e prazo.
• CHK-10 · P0 Idempotência: clique duplo ou atualizar a página não cria pedido duplicado nem cobra duas vezes.
• CHK-11 · P1 Aceite explícito dos termos (checkbox), com links para termos, trocas e privacidade.
• CHK-12 · P1 Selos de segurança e formas de pagamento visíveis; checkout sem distrações de navegação.

## 10. Pagamento (PAG)

• PAG-01 · P0 Gateways cadastráveis no admin: tipo de provedor, ambiente (teste/produção), credenciais cifradas e URL de webhook.
• PAG-02 · P0 O pagamento só é confirmado por webhook assinado e idempotente. O navegador nunca informa "pago".
• PAG-03 · P0 Estados do pagamento: pendente, em análise, aprovado, recusado, expirado, estornado, chargeback.
• PAG-04 · P0 Estorno total ou parcial pelo admin, com permissão e motivo, via gateway.
• PAG-05 · P1 Antifraude com score explicável e fila de revisão manual; pedidos em revisão ficam em espera.
• PAG-06 · P1 Chargeback com prazo, evidências, responsável e alerta antes de vencer.
• PAG-07 · P0 Antes de integrar qualquer provedor, confirmar por escrito que ele aceita vender réplicas de airsoft e armas de pressão.
• PAG-08 · P1 Conciliação diária: pagamentos do gateway × pedidos.

## 11. Frete e entrega (FRE)

• FRE-01 · P0 Cotação em tempo real por CEP (Melhor Envio, Correios ou transportadoras), com valor e prazo (somando o prazo de manuseio).
• FRE-02 · P0 Peso e dimensões obrigatórios por produto; peso cubado e embalagem padrão.
• FRE-03 · P1 Frete grátis por regra (valor mínimo, região, transportadora), exibida na loja.
• FRE-04 · P1 Retirada na loja (Americana/SP) com endereço, horário e aviso de "pronto para retirada".
• FRE-05 · P0 Itens com restrição de transporte (réplicas, gás, baterias, facas) bloqueiam serviços não permitidos; conferir as regras de cada transportadora.
• FRE-06 · P1 Seguro/valor declarado conforme o valor do pedido.
• FRE-07 · P1 Mostrar o frete no carrinho antes de pedir cadastro.
• FRE-08 · P2 Prazo de postagem prometido (ex.: até 2 dias úteis) e alerta de atraso no dashboard.

## 12. Pedido e expedição (PED)

• PED-01 · P0 Estados: PENDING_PAYMENT, PAYMENT_REVIEW, PAID, PROCESSING, PACKED, LABEL_CREATED, SHIPPED, DELIVERED, CANCELLED, REFUNDED, ON_HOLD, DELIVERY_EXCEPTION. A mudança de estado só ocorre por uma função central que valida a transição e grava um evento.
• PED-02 · P0 Tela do pedido com itens, cliente, endereço, pagamento, linha do tempo e botões por etapa.
• PED-03 · P1 Lista de separação imprimível, conferência de itens e peso real.
• PED-04 · P1 Etiqueta e rastreio gerados pelo admin; cadastro manual de rastreio quando necessário.
• PED-05 · P0 Cancelamento com regras por estado (antes do envio libera o estoque e estorna).
• PED-06 · P1 Nota fiscal (NF-e) emitida de forma integrada ou manual e anexada ao pedido; método definido com o contador.
• PED-07 · P1 Observações internas e histórico de atendimento no pedido.
• PED-08 · P1 O admin explica "por que este pedido está parado" (aguardando pagamento, estoque ou revisão).

## 13. Rastreamento e avisos (RAS)

• RAS-01 · P0 Página /rastreamento (número do pedido e e-mail) e "Meus pedidos" na conta, com linha do tempo.
• RAS-02 · P0 Rastreio automático por webhook mais rotina de conferência para os envios em aberto.
• RAS-03 · P0 E-mails automáticos: pedido recebido, pagamento aprovado, enviado (com código), saiu para entrega, entregue, problema na entrega, cancelado e reembolsado.
• RAS-04 · P1 WhatsApp opcional, com consentimento.
• RAS-05 · P1 Alerta no admin quando um envio fica N dias sem atualização.
• RAS-06 · P1 O link de rastreio do e-mail leva à página da própria loja.

## 14. Trocas, devoluções e garantia (POS)

• POS-01 · P0 Direito de arrependimento em até 7 dias corridos do recebimento nas compras online (CDC, art. 49), com reembolso integral: página própria e fluxo no sistema.
• POS-02 · P0 Garantia legal (CDC, art. 26: 30 dias para produtos não duráveis e 90 para duráveis) mais a garantia do fabricante, informadas por produto.
• POS-03 · P1 Pedido de troca ou devolução pela conta do cliente (motivo e fotos). No admin vira uma solicitação com estados: solicitada, aprovada, em trânsito, recebida, reembolsada ou trocada.
• POS-04 · P1 Logística reversa definida: quem paga o frete, etiqueta de devolução e prazo de reembolso.
• POS-05 · P1 Seminovos e usados com condição descrita e garantia visível.
• POS-06 · P1 Políticas em páginas próprias (hoje "Trocas" e "Termos de compra" abrem a mesma página).

## 15. Conta e atendimento (CON)

• CON-01 · P0 Cadastro e login, recuperação de senha, verificação de e-mail, vários endereços e histórico de pedidos.
• CON-02 · P1 Faixa de benefícios no topo (frete grátis, parcelamento, PIX, trocas), alimentada pelas Configurações.
• CON-03 · P1 Atendimento por WhatsApp flutuante, e-mail e formulário. O horário vem das Configurações; confirmar o horário oficial (o rodapé atual mostra 10:00–12:00 e 13:00–17:30 em dias úteis).
• CON-04 · P1 Páginas obrigatórias: Como comprar, Condições de frete, Trocas/devoluções/garantia, Perguntas frequentes (página própria, hoje aponta para a busca), Termos de compra, Privacidade, Quem somos/Loja física e Trabalhe conosco.
• CON-05 · P1 Prova social com dados reais: avaliações, tempo de loja, loja física e selos.
• CON-06 · P2 Blog e guias ("Novo no airsoft?") otimizados para busca.
• CON-07 · P1 Newsletter com incentivo (ex.: 5% na 1ª compra) e aviso de reposição.
• CON-08 · P2 Programa de indicação ou fidelidade.

## 16. Idade, legislação e conformidade (LEG)

• LEG-01 · P0 Venda de réplicas e armas de pressão apenas para maiores de 18 anos, com aviso no rodapé e no checkout. Modelo usado pelo GM Tático: venda exclusiva para maiores de 18 anos e produtos de uso permitido conforme a legislação vigente.
• LEG-02 · P0 Validar com advogado o que a lei exige para vender e enviar cada categoria (réplicas, carabinas de pressão, facas, gás, defesa pessoal) e decidir quais categorias a loja vende e quais exigem algum documento.
• LEG-03 · P0 Informações obrigatórias do comércio eletrônico (Decreto 7.962/2013): razão social e CNPJ, endereço, canais de contato, descrição clara do produto, preço total com frete, prazos e política de arrependimento.
• LEG-04 · P0 LGPD: política de privacidade, consentimento de cookies (já existe), base legal por dado, direitos de acesso e exclusão e canal do encarregado.
• LEG-05 · P0 Termos de compra com aceite registrado.
• LEG-06 · P1 Por pedido, guardar a versão dos termos aceita, a data e o IP.
• LEG-07 · P1 Prazo de guarda de pedidos e notas fiscais definido com o contador.

## 17. SEO e marketing (SEO)

• SEO-01 · P0 Domínio principal definido (airsoftamericana.com.br) com redirecionamento 301 do endereço da Vercel e das URLs antigas do WordPress.
• SEO-02 · P1 sitemap.xml e robots.txt dinâmicos; título e descrição únicos por produto e categoria.
• SEO-03 · P1 Dados estruturados: Product, BreadcrumbList, Organization e LocalBusiness.
• SEO-04 · P1 Open Graph por produto (imagem e preço).
• SEO-05 · P1 Feed de produtos para Google Merchant Center, verificando antes a política do Google para armas e réplicas.
• SEO-06 · P1 Analytics e pixels só depois do consentimento. Eventos: ver produto, adicionar ao carrinho, iniciar checkout e compra.
• SEO-07 · P2 E-mail marketing segmentado, avisos de reposição e carrinho abandonado.
• SEO-08 · P2 Perfil no Google Meu Negócio para a loja física.
• SEO-09 · P0 Carrinho, checkout e conta fora do índice dos buscadores; página 404 útil.

## 18. Desempenho, acessibilidade e responsividade (UX)

• UX-01 · P0 Responsivo de 320 a 2560 px, testado em Chrome, Edge, Firefox e Safari.
• UX-02 · P1 Core Web Vitals no verde: LCP até 2,5 s, INP até 200 ms e CLS até 0,1.
• UX-03 · P1 Imagens responsivas em WebP, carregamento preguiçoso abaixo da dobra e dimensões reservadas.
• UX-04 · P1 Hero com palco de altura controlada, modo "inteira" ou "preencher" e versão para celular.
• UX-05 · P1 Acessibilidade: contraste AA, foco visível, navegação por teclado, texto alternativo e rótulos nos formulários.
• UX-06 · P1 Texto com pelo menos 16 px no celular e botões com área de toque de 44 px ou mais.
• UX-07 · P1 Esqueletos de carregamento e estados vazios e de erro em todas as listas.

## 19. Segurança e privacidade (SEG)

• SEG-01 · P0 HTTPS, cabeçalhos de segurança, proteção CSRF e limite de tentativas (rate limit) em login, busca, rastreio e cupom.
• SEG-02 · P0 MFA no admin, sessões revogáveis, senha do superadmin trocada e códigos de recuperação regenerados.
• SEG-03 · P0 Permissões por função: gerente, estoque, atendimento, marketing, financeiro e somente leitura.
• SEG-04 · P0 CPF, telefone e endereço mascarados na resposta da API; versão completa só com permissão e justificativa registrada.
• SEG-05 · P0 Segredos em variáveis de ambiente ou cofre; credenciais de gateway cifradas.
• SEG-06 · P0 Dados de cartão nunca passam pelo servidor.
• SEG-07 · P1 Backup diário do banco e das imagens, com restauração testada.
• SEG-08 · P1 Auditoria com antes e depois em todas as ações sensíveis.
• SEG-09 · P1 Proteção contra robôs no cadastro, checkout e newsletter.
• SEG-10 · P1 Upload validando o tipo real do arquivo, sem SVG e com limite de tamanho.

## 20. Painel administrativo (ADM)

• ADM-01 · P0 Dashboard de ação, tudo clicável: pagamentos pendentes, pagos para separar, em separação, aguardando etiqueta, problemas na entrega, chargebacks com prazo, vendas do dia, estoque baixo e produtos sem foto.
• ADM-02 · P0 Menu por tarefa (8 grupos) e linguagem simples.
• ADM-03 · P1 Relatórios: vendas por período, mais vendidos, ticket médio, margem, estoque parado, cupons e carrinhos abandonados.
• ADM-04 · P1 Importação e exportação em CSV com prévia e desfazer.
• ADM-05 · P1 Prévia de banners e seções da home; publicação em versão, com desfazer.
• ADM-06 · P1 Estado de saúde das integrações (gateway, e-mail, frete) no painel.
• ADM-07 · P1 Tela "O que mudou e por quê" ligada ao registro de auditoria.

## 21. Monitoramento (OBS)

• OBS-01 · P1 Rastreio de erros (ex.: Sentry) na loja e na API.
• OBS-02 · P1 Monitor de disponibilidade com alerta por WhatsApp ou e-mail.
• OBS-03 · P1 Logs estruturados, sem dados sensíveis.
• OBS-04 · P1 Alerta quando um webhook falha ou a fila de e-mails trava.

## 22. Checklist "nível GM Tático"

[ ] Nenhum banner, produto ou cupom de teste visível
[ ] Todo produto à venda tem foto, preço, peso e estoque coerente
[ ] Nomes sem códigos HTML
[ ] Imagens no armazenamento da própria loja
[ ] Faixa de benefícios igual às Configurações
[ ] Frete por CEP no produto, no carrinho e no checkout
[ ] PIX com o desconto definido e parcelas corretas
[ ] Checkout verifica 18+
[ ] Pedido de teste percorre todos os estados
[ ] E-mails automáticos em cada etapa
[ ] Rastreio automático funcionando
[ ] Páginas institucionais próprias (trocas, frete, FAQ, termos, privacidade)
[ ] Celular de 360 a 430 px sem rolagem lateral
[ ] Core Web Vitals no verde
[ ] Auditoria, MFA e CPF mascarado ativos

## 23. Ordem de execução

Fase A · Limpar e consertar: CAT-01 a CAT-04, CAT-12, EST-03, EST-04, PRI-06, SEO-01.
Fase B · Vender com segurança: núcleo do pedido (PED), estoque transacional (EST), gateways cadastráveis (PAG), checkout com 18+ (CHK), conformidade (LEG) e segurança (SEG).
Fase C · Entrega e confiança: frete por CEP (FRE), etiqueta e rastreio (RAS), e-mails, páginas institucionais (CON) e trocas (POS).
Fase D · Crescer: avaliações, carrinho abandonado, SEO avançado, relatórios, blog e guias.

## 24. Decisões que dependem do dono da loja

1. Qual gateway ou banco usar, e se ele aceita réplicas de airsoft (resposta por escrito).
2. Regra do frete grátis: valor mínimo, regiões e o que entra no cálculo.
3. Parcelamento: quantas parcelas, parcela mínima e quem absorve a taxa.
4. Desconto PIX: percentual e se vale junto com cupom.
5. Prazo de postagem e transportadoras aceitas.
6. Política de troca para seminovos e usados.
7. Quais categorias serão vendidas e quais exigem documento (validar com advogado).
8. Emissão de nota fiscal: sistema e responsável.
9. Horário oficial de atendimento.
10. Domínio principal (airsoftamericana.com.br) pronto para apontar para a Vercel.

## Decisões registradas pelo lojista

• 10/12/2026 — **Sandbox mantido só para homologação/testes** (decisão revertida no mesmo dia pelo lojista, que se confundiu com o nome): existem dois “sandbox” — o gateway simulado de pagamento (payload falso, só testes automatizados, bloqueado em produção) e os ambientes de homologação do Melhor Envio/Cielo (contas reais de teste dos provedores). A loja vai operar com gateway real e a conta bancária do lojista para receber os valores (provedor a credenciar, §24.1). Até lá, o checkout bloqueia honestamente sem gateway habilitado, sem criar pedido.
