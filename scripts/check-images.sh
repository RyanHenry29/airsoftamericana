#!/bin/bash
# Script para identificar imagens grandes no projeto Airsoft Americana

echo "=== Diagnóstico de Imagens ==="

if [ ! -d "./apps/store/public" ]; then
  echo "Pasta de imagens não encontrada: ./apps/store/public"
  exit 1
fi

echo ""
echo "Imagens por tamanho (top 50 maiores):"
echo "---------------------------------------"
find ./apps/store/public -type f \( -iname "*.jpg" -o -iname "*.jpeg" -o -iname "*.png" -o -iname "*.webp" -o -iname "*.avif" \) -exec du -h {} + 2>/dev/null | sort -hr | head -50

echo ""
echo "Total de imagens por tipo:"
echo "---------------------------"
echo "JPEG/PNG: $(find ./apps/store/public -type f \( -iname "*.jpg" -o -iname "*.jpeg" -o -iname "*.png" \) | wc -l) arquivos"
echo "WebP: $(find ./apps/store/public -type f -iname "*.webp" | wc -l) arquivos"
echo "AVIF: $(find ./apps/store/public -type f -iname "*.avif" | wc -l) arquivos"
echo "SVG: $(find ./apps/store/public -type f -iname "*.svg" | wc -l) arquivos"

echo ""
echo "Tamanho total de imagens:"
du -sh ./apps/store/public 2>/dev/null

echo ""
echo "Imagens acima de 200KB (candidatas a otimização):"
find ./apps/store/public -type f \( -iname "*.jpg" -o -iname "*.jpeg" -o -iname "*.png" \) -size +200k -exec du -h {} + 2>/dev/null | sort -hr | head -20