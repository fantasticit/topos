import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalManager } from '@topos/plugin-external-agent';
import { openProcess } from '@cli/commands/runtime-scopes.js';
import { createCliExternalRuntime } from '../../fixtures/cli-external/external-runtime.js';
import { externalAgentCommand } from '../../fixtures/cli-external/external-agent-command.js';
import * as scopes from '@cli/commands/runtime-scopes.js';

afterEach(() => vi.restoreAllMocks());

it('CLI恢复与任务清理失败也清理监督器、已开会话和工作区', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-cleanup-'));
  const context = openProcess({ home, homedir: home, env: {} });
  const supervisor = { launch: vi.fn(), dispose: vi.fn(async () => undefined) };
  const recover = vi
    .spyOn(ExternalManager.prototype, 'recover')
    .mockRejectedValue(new Error('RECOVERY_FAILED'));
  const runtime = createCliExternalRuntime(context, 'local', {}, supervisor);
  try {
    await expect(runtime.ready).rejects.toThrow('RECOVERY_FAILED');
    recover.mockResolvedValue(undefined);
    await runtime.ready;
    const session = await runtime.openSession('default', 'owned');
    vi.spyOn(runtime.manager, 'dispose').mockRejectedValue(new Error('CLOSE_FAILED'));
    await expect(runtime.close()).rejects.toThrow('CLOSE_FAILED');
    expect(supervisor.dispose).toHaveBeenCalledOnce();
    expect(session.disposed).toBe(true);
    expect(session.workspace.disposed).toBe(true);
  } finally {
    context.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('任务命令恢复和close失败返回错误码，始终释放进程作用域', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-code-'));
  const errors: string[] = [];
  const contexts: ReturnType<typeof openProcess>[] = [];
  const original = scopes.openProcess;
  vi.spyOn(scopes, 'openProcess').mockImplementation((options) => {
    const context = original(options);
    contexts.push(context);
    return context;
  });
  vi.spyOn(ExternalManager.prototype, 'recover').mockRejectedValue(new Error('RECOVERY_FAILED'));
  vi.spyOn(ExternalManager.prototype, 'dispose').mockRejectedValue(new Error('CLOSE_FAILED'));
  try {
    expect(
      await externalAgentCommand(
        { kind: 'external-agent', action: 'tasks' },
        {
          env: { TOPOS_HOME: home },
          homedir: home,
          io: { out() {}, err: (text) => errors.push(text) },
        },
      ),
    ).toBe(1);
    expect(errors).toEqual(['RECOVERY_FAILED', 'CLOSE_FAILED']);
    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.disposed).toBe(true);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('工作事件订阅释放后不再投递，旧退订不误删新轮订阅', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-sink-'));
  const context = openProcess({ home, homedir: home, env: {} });
  const runtime = createCliExternalRuntime(
    context,
    'local',
    {},
    { launch: vi.fn(), dispose: vi.fn(async () => undefined) },
  );
  try {
    await runtime.ready;
    const old = vi.fn();
    const latest = vi.fn();
    const releaseOld = runtime.emitWork('owned', 'default', old);
    const releaseNew = runtime.emitWork('owned', 'default', latest);
    releaseOld();
    vi.spyOn(runtime.manager.options.workspace, 'prepare').mockResolvedValue({
      project: home,
      cwd: home,
    });
    const task = await runtime.manager.dispatch(
      {
        ownerSessionId: 'owned',
        sessionId: 'child',
        workspaceId: 'default',
        profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
        project: home,
        text: 'TASK',
      },
      async () => false,
    );
    const store = await runtime.manager.options.work(task);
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
    await runtime.close();
    context.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
