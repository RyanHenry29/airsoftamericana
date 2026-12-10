#!/usr/bin/env bash
# Verificação do gate canônico do repo (o mesmo do CI).
# Uso: bash scripts/verify-senior.sh
set -euo pipefail

cd "$(dirname "$0")/.."

echo "== Arquivos críticos =="
FILES=(
  "apps/api/src/opentelemetry.ts"
  "apps/api/src/metrics/healthz-detailed.ts"
  "apps/api/src/services/payments/generic-adapter.ts"
  "apps/api/src/services/payments/pagbank.ts"
  "apps/api/src/services/payments/gateway-config-schema.ts"
  "apps/api/src/services/payments/gateway-openapi.json"
  ".github/workflows/ci.yml"
)

for file in "${FILES[@]}"; do
  if [ -f "$file" ]; then
    echo "  OK      $file"
  else
    echo "  MISSING $file"
    exit 1
  fi
done

echo ""
echo "== Gate completo (npm run verify) =="
echo "   typecheck: shared, api, store, admin"
echo "   testes: shared, api, suíte raiz (vitest/config.mts), test locks"
npm run verify

echo ""
echo "== Admin tests =="
npm test --workspace=@airsoft/admin

echo ""
echo "=========================================="
echo "VERIFICAÇÃO CONCLUÍDA"
echo "=========================================="
