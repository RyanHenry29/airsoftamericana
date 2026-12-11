# Otimização de Performance - Guia do Projeto

Este guia documenta as ferramentas e scripts de otimização disponíveis para o Airsoft Americana.

## Ferramentas Instaladas

| Ferramenta | Uso | Instalação |
|------------|-----|------------|
| **Lighthouse** | Auditoria de performance, SEO, acessibilidade | `npm install -g @lhci/cli` |
| **minify** | Minificação de HTML, CSS, JS, JSON | `npm install -g minify` |
| **@divriots/jampack** | Otimização de imagens (WebP/AVIF), lazy-loading | Já no package.json |

## Scripts Disponíveis

### 1. Auditoria Lighthouse

```bash
# Auditoria da loja (localhost:3000)
npm run lighthouse

# Auditoria da API (localhost:4000)
npm run lighthouse:api

# Script CI com análise de scores
npm run lighthouse:ci
npm run lighthouse:ci:store
npm run lighthouse:ci:api
```

**Saída:** Relatórios em `./lighthouse/` (JSON e HTML)

### 2. Minificação de Arquivos

```bash
# Minificar arquivos na pasta public
npm run minify

# Script completo de otimização
npm run optimize
```

### 3. Diagnóstico de Imagens

```bash
# Identificar imagens grandes
npm run check-images
```

### 4. Otimização de Imagens

```bash
# Converter JPEG/PNG para WebP (requer cwebp)
npm run optimize:images

# Jampack completo (gera pasta .next otimizada)
npm run jampack:build
```

## Workflow de Otimização

### Passo 1: Build de Produção
```bash
npm run build
```

### Passo 2: Diagnóstico
```bash
# Verificar imagens grandes
npm run check-images

# Auditoria de performance
npm run lighthouse
```

### Passo 3: Minificação
```bash
npm run minify
```

### Passo 4: Otimização de Imagens
```bash
# Converter para WebP/AVIF
npm run optimize:images
```

## Métricas Alvo (Lighthouse)

- **Performance:** ≥ 90/100
- **Acessibilidade:** ≥ 90/100
- **SEO:** ≥ 90/100
- **Best Practices:** ≥ 90/100
- **PWA:** ≥ 90/100

## Dicas de Otimização

### Imagens
1. **Formato WebP** - 25-35% mais leve que JPEG
2. **Formato AVIF** - 40-50% mais leve que JPEG
3. **Lazy Loading** - `loading="lazy"` em imagens abaixo do fold
4. **Tamanhos adequados** - Não carregar imagens 2000px para 300px de exibição

### CSS
1. **Purify CSS** - Remover classes não usadas
2. **Critical CSS** - Inline CSS acima da dobra
3. **Minificação** - Remover espaços e comentários

### JavaScript
1. **Tree Shaking** - Remover código não usado
2. **Code Splitting** - Carregar apenas o necessário
3. **Minificação** - Terser/ESBuild

### HTML
1. **Minificação** - Remover espaços em branco
2. **Pré-renderização** - HTML pronto para SEO

## CI/CD

Para automatizar em GitHub Actions, adicione um workflow:

```yaml
name: Performance Audit

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  lighthouse:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
      
      - name: Install dependencies
        run: npm ci
      
      - name: Build
        run: npm run build
      
      - name: Start server
        run: npm run start &
        env:
          NODE_ENV: production
      
      - name: Run Lighthouse
        run: |
          npm install -g @lhci/cli
          lighthouse http://localhost:3000 \
            --output=json \
            --output-path=./lighthouse.json \
            --chrome-flags="--headless" \
            --budget-path=./budget.json 2>/dev/null || true
        continue-on-error: true
      
      - name: Upload Lighthouse Report
        uses: actions/upload-artifact@v4
        with:
          name: lighthouse-report
          path: lighthouse.json
```

## Budget.json Exemplo

Para limites de performance, crie `budget.json`:

```json
[
  {
    "resourceSizes": [
      {"resourceType": "script", "budget": 125},
      {"resourceType": "total", "budget": 300}
    ],
    "resourceCounts": [
      {"resourceType": "third-party", "budget": 10}
    ],
    "timing": [
      {"metric": "interactive", "budget": 3000},
      {"metric": "first-meaningful-paint", "budget": 1000}
    ]
  }
]
```

## Referências

- [Lighthouse Documentation](https://developer.chrome.com/docs/lighthouse/performance/)
- [Jampack Documentation](https://jampack.dev)
- [Web Performance Guide](https://web.dev/fast/)
- [Image Optimization in Next.js](https://nextjs.org/docs/app/building-your-application/optimizing/images)