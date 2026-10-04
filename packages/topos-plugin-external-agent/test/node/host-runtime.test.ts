import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, openSessionContext, openWorkspaceContext } from '@topos/core';
import { afterEach, expect, it, vi } from 'vitest';

import { createExternalOwnedRuntime } from '@/node/host-runtime.js';

afterEach(() => vi.restoreAllMocks());

async function fixture() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-host-runtime-'));
  const context = createProcessContext({ home, homedir: home });
  const opened = new Map<string, ReturnType<typeof openSessionContext>>();
  const closeProcesses = vi.fn(async () => undefined);
  const runtime = createExternalOwnedRuntime({
    context,
    userId: 'local',
    lifecycleId: 'lifecycle',
    pid: process.pid,
    env: {},
    processes: { access: { launch: vi.fn() }, close: closeProcesses },
    ownerAlive: () => false,
    openWorkspace: (workspaceId) =>
      openWorkspaceContext(context, { userId: 'local', workspaceId, createIfMissing: true }),
    async openSession(workspaceId, sessionId) {
      const workspace = await openWorkspaceContext(context, {
        userId: 'local',
        workspaceId,
        createIfMissing: true,
      });
      const session = openSessionContext(workspace, { sessionId });
      opened.set(`${workspaceId}/${sessionId}`, session);
      return session;
    },
    emitMonitor: () => undefined,
    abortConversations: () => undefined,
    recoveryFailed: () => undefined,
    presentationRecovery: {
      restoreVersions: async () => undefined,
      restoreFiles: async () => undefined,
    },
    createConversationChild: async () => 'child',
    emitWork: () => () => undefined,
    notify: () => undefined,
    audit: async () => undefined,
  });
  vi.spyOn(runtime.manager.options.workspace, 'prepare').mockResolvedValue({
    project: home,
    cwd: home,
  });
  return {
    context,
    home,
    runtime,
    opened,
    closeProcesses,
    async cleanup() {
      context.dispose();
      await rm(home, { recursive: true, force: true });
    },
  };
}

const request = {
  ownerSessionId: 'owner',
  sessionId: 'worker',
  workspaceId: 'workspace',
  profile: {
    id: 'codex',
    name: 'Codex',
    provider: 'codex' as const,
    command: 'codex',
    enabled: true,
  },
  project: '/project',
  text: 'TASK',
};

it('service 打开的真实会话归 owned pool 管理，各级关闭后不泄漏', async () => {
  const rig = await fixture();
  try {
    await rig.runtime.ready;
    await rig.runtime.manager.dispatch(request, async () => false);
    const worker = rig.opened.get('workspace/worker');
    expect(worker?.disposed).toBe(false);

    await rig.runtime.closeSession('workspace', 'worker');
    expect(worker?.disposed).toBe(true);

    await rig.runtime.manager.dispatch({ ...request, sessionId: 'second' }, async () => false);
    const second = rig.opened.get('workspace/second');
    await rig.runtime.closeWorkspace('workspace');
    expect(second?.disposed).toBe(true);
  } finally {
    await rig.runtime.close();
    await rig.cleanup();
  }
});

it('关闭后拒绝 service 的迟到会话，并只释放插件进程作用域', async () => {
  const rig = await fixture();
  try {
    await rig.runtime.ready;
    await rig.runtime.close();
    await expect(rig.runtime.manager.dispatch(request, async () => false)).rejects.toThrow();
    await expect(rig.runtime.openSession('workspace', 'late')).rejects.toThrow(
      '外部运行器会话池已关闭',
    );
    expect(rig.closeProcesses).toHaveBeenCalledOnce();
  } finally {
    await rig.cleanup();
  }
});
