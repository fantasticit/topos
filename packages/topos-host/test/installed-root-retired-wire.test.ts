/**
 * **`<TOPOS_HOME>/plugins/` 不再参与发现**（design §23.2）：桌面宿主只认发行 catalog。
 *
 * 判据落在盘上，而不是「插件列表里没有它」：旧入口（`installedRoot`）一旦接回来，
 * 安装来源的 staging 会先把候选物化进 `<home>/plugins.objects/`，那一步发生在任何
 * 校验之前，与候选包是否合法无关。恢复 `main.ts` 里那一行，这里当场红。
 * A4 之后 plugin-runtime 已无 installed 管线，那一行连类型检查都过不了；本用例守的是
 * 「有人另起一条从 `<home>/plugins/` 读候选的路」这一类回归。
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { startDaemon } from '@/main.js';

import { waitForAuditCleanup } from './setup-audit-cleanup.js';
import { tempHome } from './support.js';

const CANDIDATE = 'installed-candidate';

function plantCandidate(home: string): void {
  const root = path.join(home, 'plugins', CANDIDATE);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ name: CANDIDATE, version: '1.0.0', type: 'module', main: 'index.mjs' }),
  );
  writeFileSync(path.join(root, 'index.mjs'), 'export function activate() {}\n');
}

describe('桌面宿主不读 <home>/plugins/', () => {
  it('起来之后既不物化安装候选，也不在插件列表里列出它', async () => {
    const home = await tempHome();
    plantCandidate(home);
    const daemon = await startDaemon({ target: { home, userId: 'local' } });
    try {
      const listed = (await dispatchControl(daemon.host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'plugin.list',
      })) as { result?: unknown };

      expect(existsSync(path.join(home, 'plugins.objects'))).toBe(false);
      expect(JSON.stringify(listed.result ?? null)).not.toContain(CANDIDATE);
    } finally {
      await daemon.stop();
      try {
        await waitForAuditCleanup();
      } finally {
        await rm(home, { recursive: true, force: true });
      }
    }
  });
});
