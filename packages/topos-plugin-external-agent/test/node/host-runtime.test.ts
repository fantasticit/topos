import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, openSessionContext, openWorkspaceContext } from '@topos/core';
import { afterEach, expect, it, vi } from 'vitest';

import {
  cleanEnvironment,
  createExternalHostFacade,
  createExternalOwnedRuntime,
} from '@/node/host-runtime.js';
import { ExternalManager } from '@/task-manager.js';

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

it('静默后拒绝新任务但保留会话资源，关闭才释放插件进程作用域', async () => {
  const rig = await fixture();
  try {
    await rig.runtime.ready;
    const session = await rig.runtime.openSession('workspace', 'active');
    await rig.runtime.quiesce();
    await expect(rig.runtime.manager.dispatch(request, async () => false)).rejects.toThrow();
    expect(session.disposed).toBe(false);
    expect(rig.closeProcesses).not.toHaveBeenCalled();

    await rig.runtime.close();
    expect(session.disposed).toBe(true);
    await expect(rig.runtime.openSession('workspace', 'late')).rejects.toThrow(
      '外部运行器会话池已关闭',
    );
    expect(rig.closeProcesses).toHaveBeenCalledOnce();
  } finally {
    await rig.cleanup();
  }
});

it('恢复挂起时静默仍并发中断任务并持久化终态', async () => {
  let releaseRecovery!: () => void;
  const recoveryGate = new Promise<void>((resolve) => {
    releaseRecovery = resolve;
  });
  const recover = vi.spyOn(ExternalManager.prototype, 'recover').mockReturnValue(recoveryGate);
  const rig = await fixture();
  try {
    await expect.poll(() => recover.mock.calls.length).toBe(1);
    const task = await rig.runtime.manager.dispatch(request, async () => true);
    await rig.runtime.manager.repository.patch(task.id, { status: 'running' });
    expect((await rig.runtime.manager.repository.get(task.id)).status).toBe('running');
    const quiescing = rig.runtime.quiesce();
    let settled = false;
    void quiescing.finally(() => {
      settled = true;
    });

    // 中断是一条真实落盘链路（列任务、持锁变更、fsync 写回、结算工作项），空载约 0.3s，
    // 重负载实测尾部逼近 0.9s；默认 1s 上界没给这条链路留余量，这里取 10s，仍在用例 30s 之内。
    await expect
      .poll(async () => (await rig.runtime.manager.repository.get(task.id)).status, {
        timeout: 10_000,
      })
      .toBe('interrupted');
    expect(settled).toBe(false);
    releaseRecovery();
    await expect(quiescing).resolves.toBeUndefined();
  } finally {
    releaseRecovery();
    await rig.runtime.close().catch(() => undefined);
    await rig.cleanup();
  }
});

it('Host facade 的差异审阅保留任务身份并进入 manager 原子入口', async () => {
  const rig = await fixture();
  const preview = {
    fingerprint: 'review',
    cleanTarget: true,
    files: [],
    patch: '',
    truncated: false,
  };
  const diff = vi.spyOn(rig.runtime.manager, 'diff').mockResolvedValue(preview);
  try {
    const facade = createExternalHostFacade(rig.runtime);

    expect(facade).not.toHaveProperty('useWorkStore');
    await expect(facade.diffTask('task-1', 'owner', 'main', 'workspace')).resolves.toBe(preview);
    expect(diff).toHaveBeenCalledWith('task-1', 'owner', 'main', 'workspace');
  } finally {
    await rig.runtime.close();
    await rig.cleanup();
  }
});

it('续接暂停写入在任务锁内复验当前 manager 所有权', async () => {
  const rig = await fixture();
  try {
    await rig.runtime.ready;
    const task = await rig.runtime.manager.dispatch(request, async () => false);
    vi.spyOn(rig.runtime.manager, 'assertOwner').mockImplementation(() => {
      throw new Error('manager ownership changed');
    });

    const facade = createExternalHostFacade(rig.runtime);
    await expect(facade.setContinuationPaused(task.id, 'owner', 'workspace', true)).rejects.toThrow(
      'manager ownership changed',
    );
    expect(await rig.runtime.manager.repository.get(task.id)).not.toHaveProperty(
      'continuationPaused',
    );
  } finally {
    await rig.runtime.close();
    await rig.cleanup();
  }
});

it('环境表里的 PATH 是现值：宿主就绪后回填的那份，先打开的运行时也读得到', () => {
  const host: Record<string, string | undefined> = {
    PATH: '/usr/bin',
    HOME: '/h',
    UNSET: undefined,
  };
  const environment = cleanEnvironment(host);

  host['PATH'] = '/from/user/shell:/usr/bin';
  host['HOME'] = '/changed';

  expect(environment['PATH']).toBe('/from/user/shell:/usr/bin');
  expect({ ...environment }).toEqual({ PATH: '/from/user/shell:/usr/bin', HOME: '/h' });
});
