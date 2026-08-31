import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext, openWorkspaceContext } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { runWorkflowControl } from '@/node/control';

describe('流程管理控制面', () => {
  it('允许读取并修正坏模板，列表不藏起坏文档，路径逃逸被拒绝', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-workflow-control-'));
    const process = createProcessContext({ home });
    const workspace = await openWorkspaceContext(process, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
    });
    const context = {
      process,
      adapters: { host: { selectedWorkspaceId: 'default', openWorkspace: async () => workspace } },
    };
    try {
      await runWorkflowControl(context, 'write', { name: 'broken', body: 'invalid template' });
      expect(await runWorkflowControl(context, 'list', {})).toEqual(['broken']);
      expect(await runWorkflowControl(context, 'read', { name: 'broken' })).toEqual({
        name: 'broken',
        body: 'invalid template',
      });
      await expect(
        runWorkflowControl(context, 'write', { name: '../escape', body: 'bad' }),
      ).rejects.toThrow();
      await expect(runWorkflowControl(context, 'read', { name: 'missing' })).rejects.toMatchObject({
        code: 'ASSET_MISSING',
      });
    } finally {
      workspace.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
