#!/usr/bin/env node
/**
 * Script de auditoria Lighthouse para CI/CD
 * Uso: node scripts/lighthouse-ci.js [url]
 * 
 * URLs padrão:
 * - Loja: http://localhost:3000
 * - Admin: http://localhost:3001
 * - API: http://localhost:4000
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const URL = process.argv[2] || 'http://localhost:3000';
const OUTPUT_DIR = './lighthouse';

async function runLighthouse() {
  console.log(`\n=== Auditoria Lighthouse ===`);
  console.log(`URL: ${URL}`);
  
  // Criar diretório de saída
  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }
  
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const jsonPath = path.join(OUTPUT_DIR, `report-${timestamp}.json`);
  const htmlPath = path.join(OUTPUT_DIR, `report-${timestamp}.html`);
  
  try {
    // Executar Lighthouse
    execSync(
      `npx lighthouse "${URL}" \
        --output=json \
        --output-path="${jsonPath}" \
        --output=html \
        --output-path="${htmlPath}" \
        --chrome-flags="--headless --no-sandbox" \
        --quiet`,
      { stdio: 'inherit' }
    );
    
    console.log(`\n✅ Relatórios salvos em:`);
    console.log(`  - JSON: ${jsonPath}`);
    console.log(`  - HTML: ${htmlPath}`);
    
    // Analisar pontuação
    const report = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    const scores = report.categories;
    
    console.log(`\n=== Pontuações Core Web Vitals ===`);
    console.log(`Performance: ${(scores.performance.score * 100).toFixed(1)}/100`);
    console.log(`PWA: ${(scores.pwa?.score * 100 || 0).toFixed(1)}/100`);
    console.log(`Acessibilidade: ${(scores.accessibility?.score * 100 || 0).toFixed(1)}/100`);
    console.log(`SEO: ${(scores.seo?.score * 100 || 0).toFixed(1)}/100`);
    
    // Monitore problemas críticos
    const issues = [];
    if ((scores.performance?.score || 0) < 0.9) issues.push('Performance baixa');
    if ((scores.accessibility?.score || 0) < 0.9) issues.push('Acessibilidade baixa');
    if ((scores.seo?.score || 0) < 0.9) issues.push('SEO baixo');
    
    if (issues.length > 0) {
      console.log(`\n⚠️  Problemas críticos:`);
      issues.forEach(i => console.log(`  - ${i}`));
      process.exit(1);
    }
    
    console.log(`\n✅ Todas as métricas dentro da faixa aceitável`);
    
  } catch (error) {
    console.error('Erro ao executar Lighthouse:', error.message);
    console.log('\n💡 Dica: Certifique-se de que o site está rodando antes de executar a auditoria:');
    console.log('   npm run dev:store');
    process.exit(1);
  }
}

runLighthouse();