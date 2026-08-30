import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  createProcessContext,
  openWorkspaceContext,
  writeSessionAssetSelection,
} from '@topos/core';
import { describe, expect, it, vi } from 'vitest';
import { runSubagentControl } from '@/node/control';

describe('专家控制面归属', () => {
  it('只返回专家目录，读取/编辑专家资产，明确清空选择并广播配置改变', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-expert-control-'));
    const process = createProcessContext({ home });
    const workspace = await openWorkspaceContext(process, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
    });
    const notifyConfiguration = vi.fn();
    const context = {
      process,
      adapters: {
        host: {
          selectedWorkspaceId: 'default',
          openWorkspace: async () => workspace,
          assets: async () => ({ packages: [] }),
          notifyConfiguration,
        },
      },
    };
    try {
      expect(await runSubagentControl(context, 'list', {})).toEqual({ experts: [], teams: [] });
      await runSubagentControl(context, 'expert-write', {
        name: 'custom',
        body: '{"name":"custom"}',
      });
      expect(await runSubagentControl(context, 'expert-read', { name: 'custom' })).toMatchObject({
        name: 'custom',
        body: '{"name":"custom"}',
      });
      await writeSessionAssetSelection(workspace, 'session', { kind: 'team', id: 'other' });
      expect(await runSubagentControl(context, 'current', { sessionId: 'session' })).toEqual({
        summoned: null,
      });
      await runSubagentControl(context, 'clear', { sessionId: 'session' });
      expect(notifyConfiguration).toHaveBeenCalledWith('session.assets');
      await expect(
        runSubagentControl(context, 'select', {
          sessionId: 'session',
          kind: 'expert',
          id: 'missing',
        }),
      ).rejects.toMatchObject({ code: 'SUMMON_NOT_FOUND' });
    } finally {
      workspace.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
