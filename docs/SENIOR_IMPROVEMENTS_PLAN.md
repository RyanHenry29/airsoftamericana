# Plano de Melhorias para Nível Senior — Airsoft Americana

## Visão Geral

Este documento detalha as melhorias necessárias para elevar o sistema do nível "profissional" para "sênior/enterprise-grade".

---

## Sprint 1: Infraestrutura e Observabilidade

### 1.1 CI/CD Pipeline (GitHub Actions)

**Arquivo:** `.github/workflows/ci.yml`

```yaml
name: CI/CD Pipeline

on:
  pull_request:
    branches: [main, develop]
  push:
    branches: [main]

jobs:
  build:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:16
        env:
          POSTGRES_PASSWORD: postgres
          POSTGRES_DB: test_db
        ports: ['5432:5432']
        options: >-
          --health-cmd pg_isready
          --health-interval 10s
          --health-timeout 5s
          --health-retries 5

    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
          cache: 'npm'
      
      - name: Install dependencies
        run: npm ci
      
      - name: TypeCheck
        run: npm run typecheck
      
      - name: Run unit tests
        run: npm test
        env:
          DATABASE_URL: postgresql://postgres:postgres@localhost:5432/test_db
          DATABASE_URL_RUNTIME: postgresql://postgres:postgres@localhost:5432/test_db
          JWT_SECRET: test-secret-key
          GATEWAY_SECRETS_KEY: ${{ secrets.GATEWAY_SECRETS_KEY }}
      
      - name: Run security audit
        run: npm audit --audit-level high
```

### 1.2 OpenTelemetry Integration

**Instalação:**
```bash
npm install @opentelemetry/api @opentelemetry/sdk-node @opentelemetry/auto-instrumentations-node @opentelemetry/exporter-prometheus
```

**Arquivo:** `apps/api/src/opentelemetry.ts`
```typescript
import { diag, DiagConsoleLogger, DiagLogLevel } from '@opentelemetry/api';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { PrometheusExporter } from '@opentelemetry/exporter-prometheus';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';

// Configurar logging de diagnóstico
diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.INFO);

const prometheusExporter = new PrometheusExporter({
  port: 9090,
  endpoint: '/metrics',
});

export const otelSdk = new NodeSDK({
  traceExporter: prometheusExporter,
  metricExporter: prometheusExporter,
  instrumentations: [getNodeAutoInstrumentations()],
});

// Inicializar
otelSdk.start();
```

**Integração:** `apps/api/src/cli.ts`
```typescript
import './opentelemetry.js';

// ... resto do código
```

### 1.3 Health Check Aprimorado

**Novo endpoint:** `apps/api/src/routes/health-detailed.ts`
```typescript
import { fastifyPlugin } from 'fastify-plugin';
import { db } from '../db/index.js';
import { sql } from 'drizzle-orm';

export default fastifyPlugin(async (fastify) => {
  fastify.get('/health/detailed', async (request, reply) => {
    const checks = await Promise.allSettled([
      db.execute(sql`SELECT 1`),
      // Adicionar checks de gateway, redis, etc.
    ]);

    return {
      status: checks.every(c => c.status === 'fulfilled') ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      checks: {
        database: checks[0].status === 'fulfilled' ? 'ok' : 'failed',
      },
    };
  });
});
```

---

## Sprint 2: Pagamentos

### 2.1 PagBank Adapter Template

**Arquivo:** `apps/api/src/services/payments/pagbank-adapter.ts`

```typescript
import type { PaymentAdapter, CreatePaymentInput, CreatePaymentResult, CaptureResult, RefundResult, NormalizedWebhookEvent, QueryPaymentResult } from './types.js';

export class PagBankAdapter implements PaymentAdapter {
  readonly provider = 'pagbank';
  readonly signatureHeader = 'x-pagbank-signature';
  readonly webhookEchoesAccountId = true;

  constructor(private config: { accountId: string; token: string; callbackUrl: string }) {}

  isConfigured(): boolean {
    return !!this.config.token && !!this.config.accountId;
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    // Implementar criação de cobrança PagBank
    // Endpoint: POST /payments/v2/charges
  }

  async capture(providerTransactionId: string, amountCents: number): Promise<CaptureResult> {
    // Implementar captura
    // Endpoint: POST /payments/v2/charges/{id}/capture
  }

  async refund(providerTransactionId: string, amountCents: number): Promise<RefundResult> {
    // Implementar estorno
    // Endpoint: POST /payments/v2/charges/{id}/refund
  }

  verifyWebhookSignature(rawBody: string, signature: string | undefined): boolean {
    // Verificar HMAC-SHA256 do corpo com webhook secret
  }

  parseWebhook(rawBody: string): NormalizedWebhookEvent {
    // Parsear payload PagBank
  }

  async queryPayment?(providerTransactionId: string): Promise<QueryPaymentResult> {
    // Consultar status da cobrança
  }

  async queryPaymentByOrder?(orderId: string): Promise<QueryPaymentResult | null> {
    // Consultar pelo orderId PagBank
  }
}
```

### 2.2 Gateway Selection Strategy

**Arquivo:** `apps/api/src/services/payments/selection.ts`
```typescript
// Estratégia de seleção de gateway com fallback
export async function selectOptimalGateway(
  db: Db,
  paymentMethod: string,
  amountCents: number
): Promise<PaymentAdapter | null> {
  // 1. Priorizar gateway configurado como default
  // 2. Se fail no gateway atual, tentar próximo na lista
  // 3. Log de tentativa para análise
  // 4. Circuit breaker por gateway (falhas consecutivas = desabilitar temporariamente)
}
```

---

## Sprint 3: Antifraude

### 3.1 Feature Engineering para ML

**Novas features a coletar:**

```typescript
interface FraudFeatures {
  // Velocity
  ordersLast1h: number;
  ordersLast24h: number;
  ordersLast7d: number;
  
  // Device
  ipVelocity: number;          // pedidos do mesmo IP em 1h
  deviceFingerprints: string[]; // dispositivos associados ao e-mail
  
  // Comportamental
  timeOnSiteSeconds: number;
  cartAbandonment: boolean;
  searchQueries: number;
  
  // Histórico
  chargebackHistory: boolean;
  disputeCount: number;
  refundCount: number;
  
  // Geográfico
  shippingCountry: string;
  billingCountry: string;
  countriesMatch: boolean;
  
  // Valor
  averageOrderValue: number;
  valueDeviation: number;    // desvio padrão do valor
  
  // Tempo
  hourOfDay: number;
  dayOfWeek: number;
}
```

### 3.2 Modelo de Classificação Simples

**Arquivo:** `apps/api/src/services/fraud/ml-model.ts`
```typescript
// Modelo simples baseado em árvore de decisão
export async function mlRiskScore(features: FraudFeatures): Promise<{ score: number; confidence: number }> {
  // Implementar modelo RandomForest ou XGBoost
  // Ou usar serviço externo (AWS Fraud Detector, Sift, etc.)
  
  let score = 0;
  let confidence = 0.8;
  
  // Regras heurísticas iniciais
  if (features.ipVelocity > 5) score += 15;
  if (features.ordersLast24h > 3) score += 10;
  if (features.valueDeviation > 2) score += 20;
  if (features.chargebackHistory) score += 40;
  
  return { score: Math.min(100, score), confidence };
}
```

---

## Sprint 4: Monitoramento

### 4.1 Dashboard de Métricas (Grafana)

**Métricas a coletar:**

```
# Checkout
checkout_duration_seconds{status="success"}
checkout_duration_seconds{status="failed"}
checkout_concurrent_requests

# Pagamentos
payments_created_total{provider="mercadopago", method="pix"}
payments_approved_total{provider="mercadopago"}
payments_failed_total{provider="mercadopago", reason="recused"}
payment_webhook_processing_duration_seconds

# Estoque
inventory_shortage_alerts_total
inventory_movements_total{type="entrada|saida|ajuste"}

# Antifraude
fraud_score_distribution_bucket{level="baixo|medio|alto"}
chargebacks_received_total
chargebacks_won_total

# Volume
order_volume_exceeded_total
volume_check_duration_seconds
```

### 4.2 Alertas Críticos

```yaml
# Alertas a configurar
- name: checkout_sla_violation
  expr: rate(checkout_duration_seconds[5m]) > 5
  severity: critical

- name: payment_gateway_down
  expr: payments_failed_total{reason="gateway_unavailable"} > 10
  severity: critical

- name: high_fraud_rate
  expr: rate(fraud_score_distribution_bucket{level="alto"}[1h]) > 0.05
  severity: warning

- name: inventory_negative
  expr: inventory_available < 0
  severity: critical
```

---

## Sprint 5: Testes e Qualidade

### 5.1 Testes de Carga

**Ferramenta:** k6 ou artillery

```javascript
// test/load/checkout-test.js
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '30s', target: 10 },  // ramp up
    { duration: '1m', target: 10 },   // steady state
    { duration: '30s', target: 0 },   // ramp down
  ],
  thresholds: {
    http_req_duration: ['p(95)<500'],  // 95% of requests < 500ms
    http_req_failed: ['rate<0.01'],    // < 1% failures
  },
};

export default function () {
  const payload = JSON.stringify({
    guest: { name: 'Test User', email: `test+${__VU}@example.com` },
    items: [{ variantId: 'variant-1', quantity: 1 }],
    paymentMethod: 'pix',
    address: { zip: '01310-000', ... }
  });

  const res = http.post('http://localhost:4000/api/checkout', payload, {
    headers: { 'Content-Type': 'application/json' },
  });

  check(res, { 'status was 200': (r) => r.status === 200 });
  sleep(1);
}
```

### 5.2 Property-Based Testing

**Instalação:**
```bash
npm install --save-dev fast-check
```

**Exemplo:** `apps/api/src/services/checkout.property.test.ts`
```typescript
import { fc } from 'fast-check';
import { handleCheckout } from './checkout.js';

test('checkout idempotente', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.uuid(),
      fc.integer(1000, 100000),
      fc.sample({ paymentMethod: ['pix', 'cartao', 'boleto'] }, 1)[0],
      async (customerId, totalCents, paymentMethod) => {
        // Testar que múltiplos calls com mesmos parâmetros retornam resultado consistente
      }
    )
  );
});
```

---

## Sprint 6: Documentação e API

### 6.1 OpenAPI Spec Dinâmico

**Instalação:**
```bash
npm install --save-dev zod-to-openapi
```

**Arquivo:** `apps/api/src/docs/openapi.ts`
```typescript
import { z } from 'zod';
import { createSpec from 'zod-to-openapi';

const checkoutSchema = z.object({
  guest: z.object({
    name: z.string(),
    email: z.string().email(),
    cpf: z.string().optional(),
  }),
  items: z.array(z.object({
    variantId: z.string().uuid(),
    quantity: z.number().int().min(1),
  })),
  paymentMethod: z.enum(['pix', 'cartao', 'boleto']),
  // ... resto dos campos
});

export const spec = createSpec([
  {
    name: 'Checkout',
    description: 'Finalizar compra',
    route: '/api/checkout',
    method: 'POST',
    body: checkoutSchema,
    response: z.object({
      orderId: z.string().uuid(),
      orderNumber: z.string(),
      status: z.enum(ORDER_STATUSES),
      payment: z.object({
        method: z.enum(['pix', 'cartao', 'boleto']),
        provider: z.string(),
        status: z.enum(['pendente', 'autorizado', 'aprovado', 'recusado']),
      }),
    }),
  },
  // ... mais endpoints
]);
```

---

## Priorização de Implementação

### 🔴 Alta Prioridade (Mês 1)
1. CI/CD Pipeline
2. OpenTelemetry
3. Health Check detalhado
4. PagBank Adapter

### 🟠 Média Prioridade (Mês 2)
5. Cielo Adapter
6. ML Fraud Detection (modelo básico)
7. Dashboard de métricas
8. Testes de carga

### 🟡 Baixa Prioridade (Mês 3)
9. Exportação CSV relatórios
10. Reset automático de contadores
11. Circuit breaker patterns
12. Documentação OpenAPI automática

---

## Métricas de Sucesso

| Métrica | Valor Alvo | Atual |
|---------|------------|-------|
| Coverage de testes | >85% | ~65% |
| Tempo de resposta 95th percentile | <500ms | ? |
| Taxa de erro de checkout | <0.1% | ? |
| Taxa de chargeback | <1% | ? |
| Disponibilidade | 99.9% | ? |
| Tempo de recovery (auto-healing) | <30s | ? |

---

## Conclusão

Com a implementação desses planos, o sistema Airsoft Americana avançará do nível "profissional" para o nível "enterprise-grade sênior", com:

- **Robustez**: CI/CD, monitoramento, testes de carga
- **Resiliência**: Circuit breaker, retry policies, multi-gateway
- **Visibilidade**: Métricas, tracing, dashboards
- **Inteligência**: ML para antifraude
- **Escalabilidade**: Observabilidade e otimização

> **Nota:** Comece pela Sprint 1 (Infraestrutura) antes de avançar para Sprints subsequentes, pois a base é crítica para todas as outras melhorias.