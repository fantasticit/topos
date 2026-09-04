#!/usr/bin/env node
import { readFileSync } from 'node:fs';

import { runAffectedTestsForPush } from './affected-tests.mjs';
import { git } from './affected-push-git.mjs';

try {
  const repoRoot = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
  const remoteName = process.argv[2] ?? 'origin';
  const mode = process.platform === 'win32' ? 'native-windows' : 'full';
  runAffectedTestsForPush(
    readFileSync(0, 'utf8'),
    repoRoot,
    remoteName,
    undefined,
    undefined,
    mode,
  );
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`无法确定受影响的测试范围：${message}\n`);
  const exitCode =
    error && typeof error === 'object' && Number.isInteger(error.exitCode) ? error.exitCode : 1;
  process.exit(exitCode);
}
