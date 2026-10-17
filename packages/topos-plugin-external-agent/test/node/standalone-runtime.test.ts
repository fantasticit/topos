import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, openSessionContext, openWorkspaceContext } from '@topos/core';
import { type ProcessSupervisor } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExternalManager } from '@/task-manager.js';
import {
  createHandoffAuthorizers,
  createStandaloneExternalRuntime,
} from '@/node/standalone-runtime.js';
import type { AuthorizeTask } from '@/task-types.js';

afterEach(() => vi.restoreAllMocks());

function supervisor(): ProcessSupervisor {
  return {
    launch: vi.fn<ProcessSupervisor['launch']>(),
    dispose: vi.fn(async () => undefined),
  };
}

async function fixture(seed?: (context: ReturnType<typeof createProcessContext>) => Promise<void>) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-runtime-'));
  const context = createProcessContext({ home, homedir: home });
  const processes = supervisor();
  await seed?.(context);
  const runtime = createStandaloneExternalRuntime({
    context,
    userId: 'local',
    env: {},
    processSupervisor: processes,
    openWorkspace: (workspaceId) =>
      openWorkspaceContext(context, {
        userId: 'local',
        workspaceId,
        createIfMissing: true,
      }),
    openSession: (workspace, sessionId) => openSessionContext(workspace, { sessionId }),
  });
  return {
    context,
    home,
    processes,
    runtime,
    async close() {
      context.dispose();
      await rm(home, { recursive: true, force: true });
    },
  };
}

describe('独立宿主的外部 Agent 运行时', () => {
  it('恢复与任务清理失败时仍回收进程、会话和工作区', async () => {
    const recover = vi
      .spyOn(ExternalManager.prototype, 'recover')
      .mockRejectedValue(new Error('RECOVERY_FAILED'));
    const rig = await fixture();
    try {
      await expect(rig.runtime.ready).rejects.toThrow('RECOVERY_FAILED');
      recover.mockResolvedValue(undefined);
      await rig.runtime.ready;
      const session = await rig.runtime.openSession('default', 'owned');
      vi.spyOn(rig.runtime.manager, 'dispose').mockRejectedValue(new Error('CLOSE_FAILED'));

      await expect(rig.runtime.close()).rejects.toThrow('CLOSE_FAILED');
      expect(rig.processes.dispose).toHaveBeenCalledOnce();
      expect(session.disposed).toBe(true);
      expect(session.workspace.disposed).toBe(true);
    } finally {
      await rig.close();
    }
  });

  it('就绪之前，当前用户的旧分层数据已搬进新落点', async () => {
    const legacy = 'topos.external-agent/users/k-local/workspaces/k-w/conversation/k-o.json';
    const rig = await fixture((context) => context.docs.write(legacy, '{"note":"legacy"}'));
    try {
      await rig.runtime.ready;

      expect(
        await rig.context.docs.read(
          'users/local/external-agent/by-workspace/k-w/conversation/k-o.json',
        ),
      ).toBe('{"note":"legacy"}');
      expect(await rig.context.docs.read(legacy)).toBeNull();
    } finally {
      await rig.close();
    }
  });

  it('工作事件订阅以最新一轮为准，旧退订不误删新订阅', async () => {
    const rig = await fixture();
    try {
      await rig.runtime.ready;
      const old = vi.fn();
      const latest = vi.fn();
      const releaseOld = rig.runtime.emitWork('owned', 'default', old);
      const releaseNew = rig.runtime.emitWork('owned', 'default', latest);
      releaseOld();
      vi.spyOn(rig.runtime.manager.options.workspace, 'prepare').mockResolvedValue({
        project: rig.home,
        cwd: rig.home,
      });
      const task = await rig.runtime.manager.dispatch(
        {
          ownerSessionId: 'owned',
          sessionId: 'child',
          workspaceId: 'default',
          profile: {
            id: 'codex',
            name: 'Codex',
            provider: 'codex',
            command: 'codex',
            enabled: true,
          },
          project: rig.home,
          text: 'TASK',
        },
        async () => false,
      );
      const store = await rig.runtime.manager.options.work(task);
      await store.apply([
        {
          kind: 'create',
          item: {
            id: 'one',
            title: 'TASK',
            scope: 'session',
            status: 'pending',
            assignee: { kind: 'self' },
            origin: { kind: 'model' },
          },
        },
      ]);
      expect(old).not.toHaveBeenCalled();
      expect(latest).toHaveBeenCalled();

      releaseNew();
      latest.mockClear();
      await store.apply([{ kind: 'update', id: 'one', title: 'UPDATED' }]);
      expect(latest).not.toHaveBeenCalled();
    } finally {
      await rig.runtime.close();
      await rig.close();
    }
  });

  it('同名会话按工作区分别授权，旧通道注销不会删除替换后的通道', async () => {
    const channels = createHandoffAuthorizers();
    const request = (workspaceId: string) =>
      ({ task: { workspaceId, ownerSessionId: 'same' } }) as Parameters<AuthorizeTask>[0];
    const removeA = channels.register('same', 'a', async () => true);
    channels.register('same', 'b', async () => false);
    expect(await channels.authorize(request('a'))).toBe(true);
    expect(await channels.authorize(request('b'))).toBe(false);
    channels.register('same', 'a', async () => true);
    removeA();
    expect(await channels.authorize(request('a'))).toBe(true);
    expect(await channels.authorize(request('missing'))).toBe(false);
  });
});
