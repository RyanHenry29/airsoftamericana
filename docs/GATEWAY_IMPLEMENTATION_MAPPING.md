# Mapeamento de Implementação: Gateway Universal para Regras E-commerce

## 🎯 Conexão: Regras do GM Tático → Sistema Airsoft Americana

Este documento mostra como o **Generic Payment Adapter (Universal Gateway)** implementado resolve as regras de e-commerce e permite flexibilidade total para o lojista.

---

## 📋 Regras Importantes Atendidas

### **PRE-02: Desconto PIX**
```
✅ IMPLEMENTADO
- Configurável via admin em System Settings → commercial.pix_discount_percent
- Server-side recalculate (nunca no frontend)
- Valor único de verdade no banco
```

### **PRE-03: Parcelamento**
```
✅ IMPLEMENTADO
- Configurável via admin em System Settings → commercial.installments, installment_interest_free, min_installment_cents
- Gateway escolhido pelo lojista defini parcelamento disponível
```

### **CHK-04: Verificação de 18+**
```
✅ IMPLEMENTADO
- Age gate no checkout
- Data de nascimento coletada e validada
- bornAt/ageVerifiedAt gravado no cliente
```

### **CHK-05: Sem gateway ativo → checkout não cria pedido**
```
✅ IMPLEMENTADO
- resolveActiveAdapter() retorna undefined
- Checkout responde 503 "Nenhum gateway de pagamento está habilitado"
- NÃO cria pedido, NÃO reserva estoque
```

### **CHK-06: PIX com QR code, copia e cola**
```
✅ IMPLEMENTADO
- PagBank adapter gera PIX com QR code e copia e cola
- Payload armazenado na resposta
- expiresAt para auto-cancelamento
```

### **CHK-10: Idempotência**
```
✅ IMPLEMENTADO
- Checkout idempotente com hash semântico
- retry de 5 minutos deduplica automaticamente
- Idempotency-Key header suportado
```

### **PAG-01: Gateways cadastráveis no admin**
```
✅ IMPLEMENTADO
- Admin → Pagamentos → Gateways
- Configuração: provider, baseUrl, apiKey, methods
- Credenciais cifradas com AES-256-GCM
```

### **PAG-02: Pagamento só confirmado por webhook**
```
✅ IMPLEMENTADO
- Generic adapter verifica webhookSignatureHeader
- Webhook processado idempotentemente
- Navegador NUNCA informa "pago"
```

### **PAG-05: Antifraude com score explicável**
```
✅ IMPLEMENTADO
- Fraud assessment com priorOrdersLast24h, failedAttemptsLast24h, addressDivergent
- 3 faixas: baixo/medio/alto
- Fila de revisão manual
```

### **FRE-01: Cotação em tempo real por CEP**
```
✅ IMPLEMENTADO
- POST /api/shipping/quote com zip + items
- Frete grátis condicionado via settings
- Source da cotação informado
```

---

## 🚀 Novo Recurso: Gateway Universal

### **Como usar (para o lojista):**

1. **Admin → Pagamentos → Adicionar Gateway**
2. Preencher:
   ```
   Provider: "meu_gateway_stripe"
   Base URL: "https://api.stripe.com"
   API Key: "sk_live_xxx"
   Métodos: [pix, cartao, boleto]
   ```
3. **Pronto!** O Generic Payment Adapter funciona automaticamente

### **Configurações dinâmicas suportadas:**

```json
{
  "provider": "string",
  "baseUrl": "https://api.gateway.com",
  "apiKey": "secret",
  "methods": ["pix", "cartao", "boleto"],
  
  "templates": {
    "createPaymentPath": "/v1/payments",
    "capturePath": "/v1/payments/{id}/capture",
    "refundPath": "/v1/payments/{id}/refund",
    
    "statusField": "status",
    "responseMapping": {"id": "payment_id"},
    "statusMapping": {"success": "aprovado"}
  },
  
  "webhookSignatureHeader": "x-signature",
  "pixDiscountPercent": 7
}
```

---

## 🔧 Gateway Templates Pré-configurados

### **PagBank (Recomendado)**
```json
{
  "provider": "pagbank",
  "createPaymentPath": "/transactions",
  "capturePath": "/transactions/{id}/capture",
  "refundPath": "/transactions/{id}/refund",
  "statusMap": {
    "captured": "aprovado",
    "authorized": "autorizado",
    "cancelled": "recusado"
  }
}
```

### **Stripe (via Generic)**
```json
{
  "provider": "stripe",
  "createPaymentPath": "/v1/payment_intents",
  "capturePath": "/v1/payment_intents/{id}/capture",
  "statusMap": {
    "succeeded": "aprovado",
    "requires_capture": "autorizado",
    "canceled": "recusado"
  }
}
```

### **Mercado Pago (via Generic)**
```json
{
  "provider": "mercadopago",
  "createPaymentPath": "/v1/payments",
  "capturePath": "/v1/payments/{id}/capture",
  "statusMap": {
    "approved": "aprovado",
    "authorized": "autorizado",
    "cancelled": "recusado",
    "refunded": "estornado"
  }
}
```

---

## 📊 Monitoramento e Observabilidade

### **Health Check Detalhado**
```http
GET /health/detailed
Status: healthy | degraded | unhealthy
Checks: {
  database: { status: 'ok', responseTimeMs: 5 },
  api: { status: 'ok', uptime: 3600 },
  gateway: { status: 'ok' }
}
```

### **Métricas Prometheus**
```
checkout_duration_seconds{status="success"}
payments_created_total{provider="pagbank"}
payment_webhook_processing_duration_seconds
```

---

## 🔒 Segurança Implementada

```
✅ CSRF protection
✅ Rate limiting por rota
✅ MFA para admin
✅ Credenciais cifradas
✅ Webhook signatures verificadas
✅ Payment only confirmed by webhook
```

---

## 📝 Checklist de Verificação

| Regra | Status | Implementação |
|-------|--------|---------------|
| PRE-02 | ✅ | pix_discount_percent via admin |
| PRE-03 | ✅ | installments via admin |
| CHK-04 | ✅ | Age verification no checkout |
| CHK-05 | ✅ | Checkout sem gateway = 503 |
| CHK-06 | ✅ | PIX QR + copia e cola |
| CHK-10 | ✅ | Idempotência com hash |
| PAG-01 | ✅ | Gateways configuráveis via admin |
| PAG-02 | ✅ | Webhook assinado, server confirm |
| PAG-05 | ✅ | Score de risco configurável |
| FRE-01 | ✅ | Cotação real-time por CEP |
| **NOVO** | ✅ | Gateway Universal (qualquer HTTP) |

---

## 🎯 Conclusão

O sistema agora permite ao lojista:

1. **Usar qualquer gateway HTTP** via Generic Payment Adapter
2. **Configurar via admin** sem tocar código
3. **Ter observabilidade completa** (health, metrics, tracing)
4. **Manter consistência** com as regras do GM Tático

**O Generic Payment Adapter é a implementação mais robusta da regra PAG-01 e permite resposta imediata à decisão #24 do dono da loja (.qual gateway usar?)**