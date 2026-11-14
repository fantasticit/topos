import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 宿主处置后仍可能有异步审计和持久化写入。场景进程退出后再清理本次运行目录。
const root = mkdtempSync(path.join(tmpdir(), 'topos-bdd-run-'));
try {
  const entry = fileURLToPath(new URL('./cucumber.mjs', import.meta.url));
  const outcome = spawnSync(
    process.execPath,
    [...process.execArgv, entry, ...process.argv.slice(2)],
    { env: { ...process.env, TOPOS_BDD_TEMP_ROOT: root }, stdio: 'inherit' },
  );
  if (outcome.error) {
    throw outcome.error;
  }
  process.exitCode = outcome.status ?? 1;
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 10 });
}
