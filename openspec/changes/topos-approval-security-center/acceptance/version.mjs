import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { repo } from './services.mjs';

export async function version() {
  const files = [
    'topos-core/src/store/local/event-stream-index.ts',
    'topos-core/dist/store/local/event-stream-index.js',
    'topos-core/src/session/approval.ts',
    'topos-core/dist/session/approval.js',
    'topos-core/src/security/approval.ts',
    'topos-core/dist/security/approval.js',
    'topos-core/src/security/approval-authorization.ts',
    'topos-core/dist/security/approval-authorization.js',
    'topos-core/src/security/approval-policy.ts',
    'topos-core/dist/security/approval-policy.js',
    'topos-core/src/protocol/version.ts',
    'topos-host/src/host-security.ts',
    'topos-host/dist/host-security.js',
    'topos-host/dist/host-approval-policy.js',
    'topos-host/src/host-approval-policy.ts',
    'topos-cli/src/commands/cli-security.ts',
    'topos-cli/dist/commands/cli-security.js',
    'topos-app/src/app/composition/AppWorkspace.tsx',
    'topos-app/src/features/conversation/ui/requests/ComposerPermissionAnswer.tsx',
    'topos-app/src/features/security/ui/SecurityCenter.tsx',
    'topos-app/src/features/security/ui/SecurityOverviewPane.tsx',
    'topos-app/src/features/security/data/security-commands.ts',
  ];
  const hashes = {};
  for (const file of files) {
    hashes[file] = createHash('sha256')
      .update(await readFile(path.join(repo, 'packages', file)))
      .digest('hex');
  }
  return {
    baseCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
    note: '工作树增量；源码及实际加载的构建产物以 SHA-256 绑定，不宣称基线提交已包含增量。',
    hashes,
  };
}
