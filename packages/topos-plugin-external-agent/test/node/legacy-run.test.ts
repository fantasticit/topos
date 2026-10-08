import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext } from '@topos/core';
import type {
  PluginCliCommandContext,
  PluginProcessRunAttachmentProvider,
} from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

const runtimeFactory = vi.hoisted(() => vi.fn());

vi.mock('@/node/standalone-runtime.js', () => ({
  createStandaloneExternalRuntime: runtimeFactory,
}));

import { createExternalLegacySession, externalLegacyRunCompatibility } from '@/node/legacy-run.js';

const roots: string[] = [];

async function context(argv: readonly string[]) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-legacy-run-'));
  roots.push(home);
  const runtime = createProcessContext({ home });
  const execute = vi.fn(async () => 7);
  const value: PluginCliCommandContext = {
    argv,
    io: { out() {}, err() {} },
    env: {},
    runtime,
    userId: 'local',
    workspaceId: 'default',
    now: () => 1,
    isProcessAlive: () => true,
    sessionHost: { execute },
  };
  return { value, execute, runtime };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('旧 run 兼容贡献', () => {
  it('把 exact owner 的 run-scope 进程能力交给外部会话运行时', async () => {
    const fixture = await context([]);
    const processRuns = { open: vi.fn() } as unknown as PluginProcessRunAttachmentProvider;
    const close = vi.fn(async () => undefined);
    const submit = vi.fn(async (ownerSessionId: string, workspaceId: string) => ({
      id: 'task-1',
      ownerSessionId,
      workspaceId,
      status: 'completed',
    }));
    const wait = vi.fn(async () => ({ id: 'task-1', status: 'completed' }));
    const repository = {
      list: vi.fn(async () => []),
      cancel: vi.fn(async () => undefined),
    };
    runtimeFactory.mockReturnValue({
      ready: Promise.resolve(),
      profiles: vi.fn(async () => [
        {
          id: 'fixture',
          name: 'Fixture',
          provider: 'codex',
          command: 'fixture',
          enabled: true,
        },
      ]),
      listen: vi.fn(() => vi.fn()),
      emitWork: vi.fn(() => vi.fn()),
      submit,
      manager: { wait, repository, isExecuting: vi.fn(() => false) },
      close,
    });
    try {
      const session = await createExternalLegacySession(
        { ...fixture.value, processRuns },
        {
          prompt: undefined,
          promptFile: undefined,
          json: false,
          interactive: undefined,
          maxTurns: undefined,
          sessionId: 'owner-session',
          agent: 'fixture',
          project: fixture.runtime.home,
          authorizeTask: false,
        },
      );
      const emit = vi.fn();
      const result = await session.beginTurn(
        { runId: 'run-1', prompt: '执行任务' },
        {
          emit,
          ask: vi.fn(async () => ({ type: 'input' as const, outcome: 'cancelled' as const })),
          signal: new AbortController().signal,
        },
      );

      expect(runtimeFactory).toHaveBeenCalledWith(
        expect.objectContaining({ processRuns, userId: 'local' }),
      );
      expect(submit).toHaveBeenCalledWith(
        'owner-session',
        'default',
        '执行任务',
        expect.any(Function),
        expect.any(AbortSignal),
      );
      expect(result).toMatchObject({ status: 'ok' });
      expect(emit).toHaveBeenCalledWith({
        type: 'message.end',
        channel: 'answer',
        messageId: 'task-1',
      });
      expect(session.ledger).toMatchObject({ runsOpened: 1, runsReleased: 1 });
      expect(await session.listWorkspaces()).toEqual(['default']);
      expect(session.renew()).not.toBe('owner-session');
      expect(() => session.useModel('other')).toThrow('执行引擎已固定');
      await expect(session.useWorkspace('other')).rejects.toThrow('项目目录已固定');
      expect(session.enqueue).toBeDefined();
      await expect(session.enqueue!('继续')).rejects.toThrow('当前轮次已结束');
      await session.dispose();
      expect(close).toHaveBeenCalledOnce();
    } finally {
      fixture.runtime.dispose();
    }
  });

  it('接受旧 transport 选项并把会话交给通用 CLI 宿主', async () => {
    const fixture = await context([
      '执行任务',
      '--agent',
      'fixture',
      '--project',
      '/tmp',
      '--transport',
      'stdio',
    ]);
    try {
      await expect(externalLegacyRunCompatibility.claim(fixture.value)).resolves.toBe(true);
      await expect(externalLegacyRunCompatibility.execute(fixture.value)).resolves.toBe(7);
      expect(fixture.execute).toHaveBeenCalledWith(
        expect.objectContaining({ prompt: '执行任务', json: false }),
      );
    } finally {
      fixture.runtime.dispose();
    }
  });

  it('不把等号选项或 -- 后面的 token 当成旧入口', async () => {
    for (const argv of [
      ['执行任务', '--agent=fixture'],
      ['执行任务', '--', '--agent', 'fixture'],
    ]) {
      const fixture = await context(argv);
      try {
        await expect(externalLegacyRunCompatibility.claim(fixture.value)).resolves.toBe(false);
      } finally {
        fixture.runtime.dispose();
      }
    }
  });

  it('任务参数与任务文件同时出现时 fail closed', async () => {
    const fixture = await context([
      '执行任务',
      '-p',
      '/tmp/task.txt',
      '--agent',
      'fixture',
      '--project',
      '/tmp',
    ]);
    try {
      await expect(externalLegacyRunCompatibility.claim(fixture.value)).resolves.toBe(false);
      await expect(externalLegacyRunCompatibility.execute(fixture.value)).resolves.toBe(2);
      expect(fixture.execute).not.toHaveBeenCalled();
    } finally {
      fixture.runtime.dispose();
    }
  });
});
