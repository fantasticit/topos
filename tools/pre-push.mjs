#!/usr/bin/env node
import { readFileSync } from 'node:fs';

import { git, scrubGitRepositoryEnvironment } from './affected-push-git.mjs';
import { runBasicChecksForPush } from './push-basic-checks.mjs';
import { runAffectedWithReceipt } from './verify-affected.mjs';

// 钩子导出的 GIT_DIR 等不得传给构建与测试子进程（见 scrubGitRepositoryEnvironment）。
scrubGitRepositoryEnvironment(process.env);

try {
  const repoRoot = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
  const remoteName = process.argv[2] ?? 'origin';
  const mode = process.platform === 'win32' ? 'native-windows' : 'full';
  const input = readFileSync(0, 'utf8');
  runBasicChecksForPush(input, repoRoot, remoteName);
  // 受影响测试全部通过后写回执；同一 tree 已有回执（例如 pnpm verify:affected）则跳过重复运行。
  runAffectedWithReceipt(input, repoRoot, remoteName, { mode });
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`推送门禁失败：${message}\n`);
  const exitCode =
    error && typeof error === 'object' && Number.isInteger(error.exitCode) ? error.exitCode : 1;
  process.exit(exitCode);
}
