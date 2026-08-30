import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@topos/core';
import { describe, expect, it } from 'vitest';
import { createWorkspaceWorkStores } from '@/scoped-services';
import { workTreeControl } from '@/control';

describe('工作区存储服务', () => {
  it('同一运行复用底层存储，不把会话流与实例跨运行共享', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-work-scoped-'));
    const process = createProcessContext({ home });
    const workspace = await openWorkspaceContext(process, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
    });
    const first = openSessionContext(workspace, { sessionId: 'first' });
    const second = openSessionContext(workspace, { sessionId: 'second' });
    const firstRun = beginRun(first, { runId: 'first-run' });
    const secondRun = beginRun(second, { runId: 'second-run' });
    try {
      const stores = createWorkspaceWorkStores(workspace);
      const one = stores.forRun(firstRun);
      expect(stores.forRun(firstRun)).toBe(one);
      expect(stores.forRun(secondRun)).not.toBe(one);
      expect(
        await one.apply([
          {
            kind: 'create',
            item: {
              id: 'first-only',
              title: '第一条任务',
              scope: 'session',
              status: 'pending',
              assignee: { kind: 'self' },
              origin: { kind: 'model' },
            },
          },
        ]),
      ).toMatchObject({ ok: true });
      expect(await stores.forRun(secondRun).load()).toEqual([]);
      expect(
        await workTreeControl(
          { process, adapters: { host: { openWorkspace: async () => workspace } } },
          { workspaceId: 'default', sessionId: 'first' },
        ),
      ).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'first-only' })]));
    } finally {
      firstRun.dispose();
      secondRun.dispose();
      first.dispose();
      second.dispose();
      workspace.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
