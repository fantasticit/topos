/**
 * **命令行的只读主运行：交付落点写得进，工作区与主目录写不进。**
 *
 * 与 `test/host/readonly-main-run-boundary.test.ts` 同一组动作、同一组结论——两个组合根
 * 在「只读运行能写哪儿」上必须给出同一个答案。
 *
 * 主目录注入成一个独立的临时目录（不碰开发者真实的 `~`）；工作区按命令行缺省落在数据根
 * 里，与注入的主目录互不包含——包含关系碰巧成立的那一类实现因此杀得掉。
 */
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@cli/cli.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import { openProcess, openWorkspace } from '@cli/commands/runtime.js';

import { makeHome } from '@cli-test/fixtures/agent-home.js';
import type { TempHome } from '@cli-test/fixtures/agent-home.js';
import { createOfficialPluginRuntimeFixture } from '../fixtures/cli-official-plugin-runtime.js';
import {
  PROBE_FILES,
  READ_ONLY_EXPECTED,
  probeOutcomes,
  probeTransport,
  type ProbeTargets,
} from '../fixtures/readonly-probe.js';

const SILENT = { out: () => undefined, err: () => undefined };
const homes: TempHome[] = [];
const scratch: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => home.cleanup()));
  for (const dir of scratch.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** 先开一次工作区拿到它的根：探针命令要写绝对路径。 */
async function workspaceRootOf(home: TempHome, env: Readonly<Record<string, string>>) {
  const process = openProcess({ home: home.home, env });
  try {
    const workspace = await openWorkspace(process, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
    });
    try {
      return workspace.scope.root;
    } finally {
      workspace.dispose();
    }
  } finally {
    process.dispose();
  }
}

describe('命令行只读主运行的写入边界', () => {
  it('TOPOS_SANDBOX_MODE=read-only：产物两件工具与 shell 写落点成功，shell 写工作区与主目录被拒', async () => {
    const plugins = await createOfficialPluginRuntimeFixture(['artifact', 'work']);
    const home = makeHome();
    homes.push(home);
    const homedir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'topos-ro-homedir-')));
    scratch.push(homedir);
    const env = home.env({ TOPOS_SANDBOX_MODE: 'read-only' });
    try {
      const workspace = await workspaceRootOf(home, env);
      expect(path.relative(homedir, workspace).startsWith('..')).toBe(true);
      const targets: ProbeTargets = { workspace, homedir };
      const model = probeTransport(targets);

      const code = await runCli(['run', '探针', '--session', 's-readonly-probe'], SILENT, {
        env,
        homedir,
        connect: createInProcessConnector({
          modelTransport: model,
          pluginContributions: plugins.registry,
        }),
      });

      expect(code).toBe(0);
      expect(probeOutcomes(model.requests)).toEqual(READ_ONLY_EXPECTED);
      expect([
        existsSync(path.join(workspace, 'out', PROBE_FILES.published)),
        existsSync(path.join(workspace, 'drafts', PROBE_FILES.draft)),
        existsSync(path.join(workspace, 'out', PROBE_FILES.shellLanding)),
        existsSync(path.join(workspace, PROBE_FILES.shellWorkspace)),
        existsSync(path.join(homedir, PROBE_FILES.shellHome)),
      ]).toEqual([true, true, true, false, false]);
    } finally {
      await plugins.revoke();
    }
  });
});
