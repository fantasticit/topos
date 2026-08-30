import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  createProcessContext,
  openWorkspaceContext,
  type PluginCliCommandContext,
} from '@topos/core';
import { describe, expect, it } from 'vitest';
import { assetCliCommand } from '@/node/asset-cli';

describe('插件只读资产命令语法', () => {
  it.each(['expert', 'workflow'])('%s 保留列表、正文、参数拒绝与释放语义', async (name) => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-asset-cli-'));
    const process = createProcessContext({ home });
    const workspace = await openWorkspaceContext(process, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
    });
    const output: string[] = [];
    let opened = 0;
    let disposed = 0;
    const base: Omit<PluginCliCommandContext, 'argv'> = {
      env: {},
      cwd: home,
      io: { out: (line) => output.push(line), err: () => undefined },
      services: {
        now: () => 1,
        daemonHealth: () => ({
          state: 'running',
          reason: 'healthy',
          supervision: 'platform',
          lastScheduledEpochMs: 1,
          pid: 1,
        }),
        openProcess: async () => ({ process, userId: 'local', home, dispose() {} }),
        openWorkspace: async () => {
          opened++;
          return {
            process,
            workspace,
            userId: 'local',
            home,
            dispose() {
              disposed++;
            },
          };
        },
      },
    };
    const command = assetCliCommand(name, name, () => ({
      names: async () => ['b', 'a'],
      read: async (id) => (id === 'a' ? 'body\n' : null),
      emptyHint: 'empty',
    }));
    try {
      expect(await command.run({ ...base, argv: ['list'] })).toBe(0);
      expect(output.splice(0)).toEqual(['a', 'b']);
      expect(await command.run({ ...base, argv: ['show', 'a'] })).toBe(0);
      expect(output.splice(0)).toEqual(['body']);
      expect(await command.run({ ...base, argv: ['show', 'missing'] })).toBe(2);
      const before = opened;
      for (const argv of [
        [],
        ['show'],
        ['add', './x'],
        ['remove', 'x'],
        ['list', 'extra'],
        ['show', 'a', 'extra'],
      ]) {
        expect(await command.run({ ...base, argv })).toBe(2);
      }
      expect(opened).toBe(before);
      expect(disposed).toBe(opened);
    } finally {
      workspace.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
