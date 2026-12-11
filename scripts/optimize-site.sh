#!/bin/bash
# Script de otimização para Airsoft Americana
# Uso: npm run optimize-site

set -e

echo "=== Otimizando site Airsoft Americana ==="

SITE_URL="${SITE_URL:-http://localhost:3000}"

# 1. Rodar Lighthouse para diagnóstico
echo ">>> Rodando Lighthouse..."
if command -v lighthouse &> /dev/null; then
  mkdir -p ./lighthouse
  lighthouse "$SITE_URL" \
    --output=json \
    --output-path=./lighthouse/report.json \
    --output=html \
    --output-path=./lighthouse/report.html \
    --chrome-flags="--headless" \
    --quiet || echo "Lighthouse: Site não disponível em $SITE_URL"
  echo "Lighthouse salvo em ./lighthouse/"
fi

# 2. Minificar arquivos estáticos (HTML, CSS, JS) com tdewolff/minify
echo ">>> Minificando arquivos estáticos..."
if command -v minify &> /dev/null; then
  # HTML
  if [ -d "./public" ]; then
    find ./public -name "*.html" -exec minify --type html --replace {} \; 2>/dev/null || true
  fi
  if [ -d "./apps/store/.next" ]; then
    find ./apps/store/.next -name "*.html" -exec minify --type html --replace {} \; 2>/dev/null || true
  fi
  
  # CSS
  if [ -d "./public" ]; then
    find ./public -name "*.css" -exec minify --type css --replace {} \; 2>/dev/null || true
  fi
  if [ -d "./apps/store/.next" ]; then
    find ./apps/store/.next -name "*.css" -exec minify --type css --replace {} \; 2>/dev/null || true
  fi
  
  # JS
  if [ -d "./public" ]; then
    find ./public -name "*.js" -exec minify --type js --replace {} \; 2>/dev/null || true
  fi
  if [ -d "./apps/store/.next" ]; then
    find ./apps/store/.next -name "*.js" -exec minify --type js --replace {} \; 2>/dev/null || true
  fi
  
  # JSON
  find ./public -name "*.json" -exec minify --type json --replace {} \; 2>/dev/null || true
  
  echo "Arquivos minificados com sucesso"
else
  echo "minify não encontrado - instale com: npm install -g minify"
fi

# 3. Otimizar imagens com jampack
echo ">>> Otimizando imagens com Jampack..."
cd ./apps/store
if [ -f "next.config.js" ]; then
  npx jampack . --output=./out --webp --avif --lazy-load 2>/dev/null || echo "Jampack: Execute 'npm run build' primeiro ou configure next.config.js"
fi
cd ../..

# 4. Usar Jampack no modo de build
echo ">>> Otimizando build de produção..."
cd ./apps/store
npm run build
cd ../..

# 5. Otimizar imagens após build
echo ">>> Otimizando imagens geradas..."
if command -v cwebp &> /dev/null; then
  echo "WebP tool disponível - imagens podem ser convertidas"
fi

if command -v avifenc &> /dev/null; then
  echo "AVIF tool disponível - imagens podem ser convertidas"
fi

# 6. Remover arquivos temporários
echo ">>> Limpando arquivos temporários..."
rm -rf ./.next/cache 2>/dev/null || true
rm -rf ./node_modules/.cache 2>/dev/null || true
rm -rf ./public/build 2>/dev/null || true

# 7. Gerar relatório de tamanho
echo ">>> Relatório de tamanho atual..."
du -sh ./apps/store/.next 2>/dev/null || true
du -sh ./apps/store/public 2>/dev/null || true

echo "=== Otimização concluída ==="
echo ""
echo "Relatórios disponíveis:"
echo "  - ./lighthouse/report.html (análise completa)"
echo "  - ./lighthouse/report.json (dados estruturados)"