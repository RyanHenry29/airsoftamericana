# Inventário funcional — levantamento do espelho (base: site antigo GM Tático/TiendaNube)

Mapeado a partir do HTML salvo. Status = o que a nova plataforma entrega.

| Módulo | No espelho | Status novo |
|---|---|---|
| Catálogo | Categorias Airsoft, Tiro Esportivo, Upgrades, Loadout, Life Style, Aventura, Promoções | `categories` + storefront com filtros/busca/ordenação/paginação/SEO |
| Produtos | Preços, descontos, parcelamento, disponibilidade | PDP com galeria, variantes, parcelamento, desconto PIX, frete por CEP, relacionados, 18+ |
| Carrinho | Adição/remoção/subtotal, desconto PIX | Carrinho persistente + cupom + frete recalculados no servidor |
| Frete | Correios, frete grátis | `/api/shipping/quote` por CEP+peso, frete grátis condicionado |
| Pagamentos | Cartão (Visa, Mastercard, Elo, Amex, Hipercard), PIX, boleto, parcelamento | Camada plugável por gateway (sandbox, Mercado Pago, PagBank, Cielo). O lojista escolhe no admin |
| Clientes | Login, cadastro, acompanhamento | Auth de cliente + pedidos rastreados. LGPD (export/delete do titular pelo admin): **não implementado** (só listagem/detalhe/criação de clientes) |
| Pedidos | Compra e rastreamento | Máquina de estados completa + histórico imutável + expedição/rastreio |
| Marketing | Cupons, newsletter, ofertas | Cupons por valor/percentual/frete, banners, destaques. Promoções: sem motor de aplicação (só existe a tabela `promotions`, sem consumo no código — vale o cupom) |
| Atendimento | WhatsApp, loja física Americana, páginas informativas | WhatsApp configurável, `/quem-somos`, `/atendimento`, blog real (leitura pública `/api/store/blog` + gestão `/api/admin/blog` no painel; página `/blog` na loja) |
| Estoque | Indisponível/esgotado | Físico/reservado/disponível, movimentos com motivo, alertas, reservas transacionais |
| Chargeback | Reclamação: banco aceitava disputa fácil | Score de risco pré-captura, 3 faixas, captura posterior, central de disputas, evidências em PDF, listas de monitoramento. 3DS: **não verificado como fluxo ativo** (há apenas a flag de configuração `require3ds`, sem consumo nos adapters atuais) |

## Divergências assumidas (documentadas)
- **Gateway não presumido:** nenhuma credencial do espelho foi reutilizada. Adapters reais para MP/PagBank/Cielo + sandbox rotulado.
- **Catálogo de produtos:** o seed cria só itens DEMO (marcados `[DEMO]`, sem dados de concorrente) — o catálogo real **migrou** do WooCommerce público via script de importação (`apps/api/src/cli/migrate-woocommerce-catalog.ts`, com `--apply` sobre o importador CSV do painel): 313 produtos no banco local em 2026-12-10 (CSV em `docs/importacao/catalogo-woocommerce-2026-12-10.csv`; detalhes em `docs/IMPORTACAO-CATALOGO-WOOCOMMERCE-2026-12-10.md`). Entrada recorrente continua sendo a importação CSV autorizada pelo painel, não o seed.
