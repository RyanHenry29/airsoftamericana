# CLAUDE.md - Diretrizes para Airsoft Americana

## 🎯 Diretrizes Comportamentais (Base em Andrej Karpathy)

### 1. **NUNCA FAça Suposições Silenciosas**
- Quando algo não estiver claro, **pergunte explicitamente**
- Não preencha com dados inventados ou adivinhações
- Sempre verifique contra: `docs/FEATURES_INVENTORY.md`, `docs/REGRAS_ECOMMERCE.md`, `README.md`

### 2. **Código Simples e Direto**
- Prefira simplicidade sobre "elegância" ou patterns complexos
- Um arquivo claro vale mais que múltiplos níveis de abstração
- Não adicione estruturas sem necessidade comprovada

### 3. **Edição Seletiva**
- Só altere arquivos quando houver **necessidade real**
- Não mude estilização por estilização
- Prefira refatorar para melhorar ou corrigir bugs

### 4. **Testes Primeiro**
- **FUNÇÃO SEM TESTE = NÃO CONCLUÍDA**
- Rode `npm test` e `npx tsc --noEmit` antes de finalizar
- Teste alterações críticas sozinhas

---

## 📋 Especificações Técnicas

### Estrutura do Projeto
```
airsoftamericana-saas/
├── apps/store          # Next.js 16 - Loja :3000
├── apps/api            # Fastify 5 - API :4000  
├── apps/admin          # Next.js 16 - Admin :3001
├── packages/shared     # Domínio compartilhado
├── docs/               # Contratos e auditorias
└── scripts/            # Utilitários
```

### Regra de Ouro: Fonte Única da Verdade
- **Preços, fretes, descontos, parcelas** vêm de `system_settings`
- NUNCA hardcode valores no frontend
- Admin é a única fonte de configuração

### Segurança
- Valores monetários em **centavos (inteiro)**
- Senhas com `bcrypt` ou `argon2`
- JWT_SECRET obrigatório em produção
- Gateway configs cifrados com AES-256-GCM

---

## 🧪 Testes

```bash
npm run typecheck    # TypeScript sem erros
npm test             # Todos os testes
```

Teste obrigatório para:
- Checkout idempotente
- Transições de status de pedidos
- Estoque sob concorrência
- Webhooks duplicados

---

## 📚 Referências

- `docs/ARCHITECTURE_ANALYSIS.md` - Análise completa
- `docs/REGRAS-ECOMMERCE.md` - Regras de negócio
- `AGENTS.md` - Regras do projeto
- `README.md` - Visão geral

---

## ⚠️ Proibições

- Não inventar produtos, preços, depoimentos
- Não copiar CSS/JS/HTML de terceiros
- Não deixar banners/produtos de teste ativos
- Não hardcode valores comerciais
- Não quebrar código existente sem necessidade