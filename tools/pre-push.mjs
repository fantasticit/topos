#!/usr/bin/env node
import { readFileSync } from 'node:fs';

import { runAffectedTestsForPush } from './affected-tests.mjs';
import { git } from './affected-push-git.mjs';
import { runBasicChecksForPush } from './push-basic-checks.mjs';

try {
  const repoRoot = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
  const remoteName = process.argv[2] ?? 'origin';
  const mode = process.platform === 'win32' ? 'native-windows' : 'full';
  const input = readFileSync(0, 'utf8');
  runBasicChecksForPush(input, repoRoot, remoteName);
  runAffectedTestsForPush(input, repoRoot, remoteName, undefined, undefined, mode);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`推送门禁失败：${message}\n`);
  const exitCode =
    error && typeof error === 'object' && Number.isInteger(error.exitCode) ? error.exitCode : 1;
  process.exit(exitCode);
}
