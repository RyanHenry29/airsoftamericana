# SKILL: Airsoft Americana Enhanced

## 🎯 Habilidades Específicas para este Projeto

**Escopo:** Loja virtual Airsoft Americana (www.airsoftamericana.com.br)  
**Tecnologia Base:** Next.js 16, Fastify 5, PostgreSQL, Drizzle ORM

---

## 🔧 Skills Modulares Disponíveis

### 1. **Product-Marketing** (base)
**Arquivo:** `docs/FEATURES_INVENTORY.md`
- Entender público: comprador de airsoft/replicas
- Nicho técnico: sistemas de tiro, AEG/GBBR, calibres
- Posicionamento: loja especializada, não genérica

### 2. **E-commerce Architecture**
**Regras:**
- `PRI-01` a `PRI-07` - Preço, estoque, frete configuráveis via admin
- `PAG-01` a `PAG-08` - Gateways configuráveis pelo lojista
- `EST-01` a `EST-08` - Controle transacional de estoque
- `CHK-01` a `CHK-12` - Checkout completo com 18+ verification

### 3. **Payment Gateways**
**Suportados:**
- `pagbank` - Gateway nativo (implementado)
- `generic` - Universal via admin (implementado)
- `mercadopago`, `cielo`, `stripe` - Configuráveis

**Configuração via Admin:**
```json
{
  "provider": "nome_gateway",
  "baseUrl": "https://api.gateway.com",
  "apiKey": "secret",
  "methods": ["pix", "cartao", "boleto"]
}
```

### 4. **Observabilidade**
- OpenTelemetry: `apps/api/src/opentelemetry.ts`
- Health Check: `/health/detailed`
- Métricas Prometheus: porta 9090

### 5. **Quality Gates**
Antes de qualquer mudança:
```bash
npm run typecheck    # Obrigatório
npm test             # Obrigatório
```

---

## 📋 Workflow de Execução

1. **Verificar:** `docs/FEATURES_INVENTORY.md` para capabilidades
2. **Planejar:** Usar `todowrite` para tarefas multi-etapas
3. **Executar:** fazer em paralelo quando possível
4. **Verificar:** rodar testes relevantes
5. **Documentar:** atualizar docs se necessário

---

## ⚠️ Bloqueios Reais (NÃO falso positivo)

- Credenciais faltando (`JWT_SECRET`, `GATEWAY_SECRETS_KEY`)
- Dados de produção sendo testados
- Deploy irreversível sem confirmação

---

## 🎯 Prioridades

1. **P0:** Funcionalidade que não pode falhar
2. **P1:** Melhoria de experiência/usuário
3. **P2:** Otimização/estética

---

## 📞 Suporte Técnico

Logs em: `~/.local/share/opencode/log/opencode.log`  
Testes: `npm test --workspace apps/api`  
Build: `npm run build -w @airsoft/api`