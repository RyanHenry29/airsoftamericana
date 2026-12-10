// file: scripts/prepare-2a-apply.mts, target: tsx (Node)
// purpose: CICLO COMPLETO de preparacao do apply da 2a passagem, em uma
//          comando. Roda, em ordem:
//
//            1) scripts/backup-2a.mjs         (dump consistente + restore test real)
//            2) scripts/gen-rollback-2a.mts    (gera e TESTA o rollback transacional)
//            3) grava o pin do backup em docs/migration/APPLY-2A-BACKUP-PIN.json
//            4) scripts/apply-2a-gated.mts     (DRY-RUN: refaz todas as verificacoes)
//            5) imprime o comando exato de autorizacao
//
//          Nenhum passo escreve em producao: o backup e leitura, o rollback e
//          testado em cluster PG17 local, e o gate em dry-run nao grava nada.
//
//          Por que existe: quando o gate aborta por concorrencia (outra frente
//          testando estoque em producao), o operador precisa refazer backup,
//          rollback e dry-run — e trocar o pin do backup na mao. Isso deu
//          trabalho tres vezes na madrugada de 09->10/12/2026. Aqui e um comando.
//
//          uso:
//            npx tsx scripts/prepare-2a-apply.mts --env "<arquivo local com DATABASE_URL>"
//            npx tsx scripts/prepare-2a-apply.mts --env "<arquivo.env>" --backup-id apply2a-<timestamp>
//          env:
//            MAX_IDADE_BACKUP_MIN (default 120) — idade maxima do backup para o gate aceitar
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const AAENV = process.env.AAENV ?? "C:/Users/Henryxin7/AppData/Local/Temp/opencode/aaenv";
const PIN_REL = "docs/migration/APPLY-2A-BACKUP-PIN.json";
const args = process.argv.slice(2);
const arg = (nome: string) => {
  const comEq = args.find((a) => a.startsWith(`--${nome}=`));
  if (comEq) return comEq.split("=").slice(1).join("=");
  const i = args.indexOf(`--${nome}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const envFile = arg("env");
const backupId = arg("backup-id");
if (!envFile) {
  console.error("uso: npx tsx scripts/prepare-2a-apply.mts --env <arquivo.env>");
  process.exit(2);
}

const passo = (n: number, titulo: string) => console.log(`\n=== ${n}. ${titulo} ===`);
const rodar = (cmd: string, cmdArgs: string[], env: Record<string, string> = {}) => {
  const r = spawnSync(cmd, cmdArgs, {
    cwd: REPO, encoding: "utf8", windowsHide: true, shell: process.platform === "win32",
    env: { ...process.env, ...env },
  });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  console.log(out.trim().split("\n").slice(-25).join("\n"));
  return r.status ?? 1;
};

// ------------------------------------------------------------------ 1. backup
passo(1, "backup consistente + restore test real");
if (backupId) console.log(`  BACKUP_ID=${backupId}`);
const backupEnv: Record<string, string> = { AAENV };
if (backupId) backupEnv.BACKUP_ID = backupId;
const stBackup = rodar("node", ["scripts/backup-2a.mjs"], backupEnv);
if (stBackup !== 0) {
  console.error("\nFALHOU no backup — nada foi gravado. Corrija e rode de novo.");
  process.exit(3);
}

// descobre qual backup foi criado (o mais recente em AAENV/backups)
const { readdirSync } = await import("node:fs");
const ids = readdirSync(join(AAENV, "backups"), { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name.startsWith("apply2a-"))
  .map((d) => d.name).sort();
const BACKUP_ID = ids[ids.length - 1];
const manifesto = JSON.parse(readFileSync(join(AAENV, "backups", BACKUP_ID, "manifesto-backup.json"), "utf8"));
console.log(`  backup gerado: ${BACKUP_ID} · dump sha256=${manifesto.dump.sha256.slice(0, 16)} · restore_test=${manifesto.restore_test.veredito}`);
if (manifesto.restore_test.veredito !== "RESTAURAVEL E IDENTICO") {
  console.error("\nFALHOU: restore test do backup nao passou. O pin NAO foi gravado.");
  process.exit(3);
}

// ------------------------------------------------------------------ 2. rollback
passo(2, "gerar e testar o rollback transacional");
const stRollback = rodar("npx", ["tsx", "scripts/gen-rollback-2a.mts"], { BACKUP_ID, AAENV });
if (stRollback !== 0) {
  console.error("\nFALHOU no rollback — o pin NAO foi gravado.");
  process.exit(3);
}

// ------------------------------------------------------------------ 3. pin
passo(3, "gravar o pin do backup");
const pin = {
  backup_id: BACKUP_ID,
  dump_sha256: manifesto.dump.sha256,
  dump_bytes: manifesto.dump.bytes,
  snapshot_em: manifesto.snapshot_em,
  restore_test: manifesto.restore_test.veredito,
  tabelas_identicas: `${manifesto.restore_test.tabelas_identicas}/${manifesto.restore_test.tabelas_total}`,
  colunas_divergentes_no_restaurado: manifesto.restore_test.colunas_divergentes_no_restaurado ?? null,
  gerado_em: new Date().toISOString(),
  nota: "Pin do backup validado do apply da 2a passagem. Escrito por scripts/prepare-2a-apply.mts. O gate confere dump == pin == manifesto.",
};
const pinPath = join(REPO, PIN_REL);
writeFileSync(pinPath, JSON.stringify(pin, null, 2) + "\n", "utf8");
console.log(`  ${PIN_REL}`);
console.log(`  backup_id=${pin.backup_id} · dump sha256=${pin.dump_sha256}`);

// ------------------------------------------------------------------ 4. dry-run
passo(4, "dry-run do gate (nao escreve nada)");
const stGate = rodar("npx", ["tsx", "scripts/apply-2a-gated.mts", "--env", envFile], { BACKUP_ID, AAENV });
if (stGate !== 0) {
  console.error("\nO gate ABRIROU (dry-run). NADA foi gravado. As Razoes estao em docs/migration/APPLY-2A-EXECUCAO.json.");
  console.error("Causa provavel: concorrencia — outra frente mexeu no catalogo em producao. Refaca o ciclo em janela limpa.");
  process.exit(3);
}

// ------------------------------------------------------------------ 5. comando
passo(5, "pronto — comando de autorizacao");
console.log(`  npx tsx scripts/apply-2a-gated.mts --env "${envFile}" --apply --autorizar=APPLY-2A-PRODUCAO`);
console.log(`\n  backup: ${BACKUP_ID} (pin ${PIN_REL})`);
console.log("  O apply so roda com autorizacao explicita do titular. Ate la, nada foi gravado no catalogo.");
