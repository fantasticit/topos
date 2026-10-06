import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createProcessContext } from '@topos/core';
import type { PluginCliCommandContext, PluginProcessAccess } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EXTERNAL_AGENT_USAGE, executeExternalAgentCliCommand } from '@/node/cli-command.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function commandContext(argv: readonly string[]) {
  const home = await mkdtemp(path.join(tmpdir(), 'topos-external-cli-'));
  roots.push(home);
  const runtime = createProcessContext({ home });
  const out: string[] = [];
  const err: string[] = [];
  const context: PluginCliCommandContext = {
    argv,
    io: { out: (text) => out.push(text), err: (text) => err.push(text) },
    env: {},
    runtime,
    userId: 'local',
    workspaceId: 'workspace-a',
    now: () => 1,
    isProcessAlive: () => false,
  };
  return { context, runtime, out, err };
}

describe('外部 Agent 插件命令', () => {
  it('档案维护只使用共享文档存储，不启动任务运行时', async () => {
    const fixture = await commandContext([
      'upsert',
      'codex-1',
      '--provider',
      'codex',
      '--name',
      '本机执行器',
    ]);
    const createRuntime = vi.fn(() => {
      throw new Error('不应启动');
    });
    try {
      await expect(
        executeExternalAgentCliCommand(fixture.context, { createRuntime }),
      ).resolves.toBe(0);
      expect(createRuntime).not.toHaveBeenCalled();
      expect(
        JSON.parse(fixture.out[0]!).profiles.find(
          (profile: { readonly id: string }) => profile.id === 'codex-1',
        ),
      ).toMatchObject({ id: 'codex-1', name: '本机执行器', provider: 'codex' });
    } finally {
      fixture.runtime.dispose();
    }
  });

  it('帮助和参数错误由插件自己给出稳定退出码', async () => {
    const help = await commandContext(['--help']);
    const invalid = await commandContext(['merge', 'task-1', '--session', 'session-1']);
    try {
      await expect(executeExternalAgentCliCommand(help.context)).resolves.toBe(0);
      await expect(executeExternalAgentCliCommand(invalid.context)).resolves.toBe(2);
      expect(help.out).toEqual([EXTERNAL_AGENT_USAGE]);
      expect(invalid.err).toHaveLength(1);
    } finally {
      help.runtime.dispose();
      invalid.runtime.dispose();
    }
  });

  it('任务列表只展示当前工作区并关闭插件自建运行时', async () => {
    const fixture = await commandContext(['tasks']);
    const close = vi.fn(async () => undefined);
    const runtime = {
      ready: Promise.resolve(),
      close,
      manager: {
        repository: {
          list: vi.fn(async () => [
            { id: 'visible', workspaceId: 'workspace-a' },
            { id: 'hidden', workspaceId: 'workspace-b' },
          ]),
        },
      },
    };
    try {
      await expect(
        executeExternalAgentCliCommand(fixture.context, {
          createRuntime: () => runtime as never,
        }),
      ).resolves.toBe(0);
      expect(JSON.parse(fixture.out[0]!)).toEqual([{ id: 'visible', workspaceId: 'workspace-a' }]);
      expect(close).toHaveBeenCalledOnce();
    } finally {
      fixture.runtime.dispose();
    }
  });

  it('恢复与多级清理都失败时递归保留每一项叶子错误', async () => {
    const fixture = await commandContext(['tasks']);
    const runtime = {
      ready: Promise.reject(new Error('RECOVERY_FAILED')),
      close: vi.fn(async () =>
        Promise.reject(
          new AggregateError(
            [
              new Error('CLOSE_SESSION_FAILED'),
              new AggregateError(
                [new Error('CLOSE_WORKSPACE_FAILED'), new Error('CLOSE_SUPERVISOR_FAILED')],
                'INNER_CLEANUP',
              ),
            ],
            'OUTER_CLEANUP',
          ),
        ),
      ),
    };
    try {
      await expect(
        executeExternalAgentCliCommand(fixture.context, {
          createRuntime: () => runtime as never,
        }),
      ).resolves.toBe(1);
      expect(fixture.err).toEqual([
        'RECOVERY_FAILED',
        'CLOSE_SESSION_FAILED',
        'CLOSE_WORKSPACE_FAILED',
        'CLOSE_SUPERVISOR_FAILED',
      ]);
      await expect(fixture.runtime.docs.list('')).resolves.toEqual([]);
    } finally {
      fixture.runtime.dispose();
    }
  });

  it('任务动作成功后关闭失败仍不得返回成功', async () => {
    const fixture = await commandContext(['tasks']);
    const runtime = {
      ready: Promise.resolve(),
      close: vi.fn(async () => Promise.reject(new Error('CLOSE_FAILED'))),
      manager: { repository: { list: vi.fn(async () => []) } },
    };
    try {
      await expect(
        executeExternalAgentCliCommand(fixture.context, {
          createRuntime: () => runtime as never,
        }),
      ).resolves.toBe(1);
      expect(fixture.err).toEqual(['CLOSE_FAILED']);
    } finally {
      fixture.runtime.dispose();
    }
  });

  it('真实独立运行时关闭后共享进程文档仍由组合根持有', async () => {
    const fixture = await commandContext(['tasks']);
    try {
      await expect(executeExternalAgentCliCommand(fixture.context)).resolves.toBe(0);
      await fixture.runtime.docs.write('shared-context-probe', 'still-open');
      await expect(fixture.runtime.docs.read('shared-context-probe')).resolves.toBe('still-open');
    } finally {
      fixture.runtime.dispose();
    }
  });

  it('档案检查只消费 CLI 组合根签发的声明式进程 access', async () => {
    const fixture = await commandContext(['check', 'codex']);
    const launch = vi.fn<PluginProcessAccess['launch']>(async () =>
      Promise.reject(new Error('POLICY_DENIED')),
    );
    try {
      await expect(
        executeExternalAgentCliCommand({ ...fixture.context, processes: { launch } }),
      ).resolves.toBe(0);
      expect(launch).toHaveBeenCalled();
      expect(launch.mock.calls[0]?.[0]).toMatchObject({
        requestId: 'external-profile-check',
        executableId: 'codex',
        cwdKind: 'user-home',
      });
    } finally {
      fixture.runtime.dispose();
    }
  });

  it('diff 与 merge 都经任务管理器的原子审阅入口执行', async () => {
    const diffFixture = await commandContext([
      'diff',
      'task-1',
      '--session',
      'owner',
      '--target-branch',
      'main',
    ]);
    const mergeFixture = await commandContext([
      'merge',
      'task-1',
      '--session',
      'owner',
      '--fingerprint',
      'review-1',
      '--target-branch',
      'main',
    ]);
    const task = {
      id: 'task-1',
      workspaceId: 'workspace-a',
      status: 'completed',
      directory: { project: '/project', cwd: '/project', git: {} },
    };
    const diff = vi.fn(async () => ({ fingerprint: 'review-1', files: [], patch: '' }));
    const merge = vi.fn(async () => ({ conflict: false }));
    const runtime = {
      ready: Promise.resolve(),
      close: vi.fn(async () => undefined),
      manager: {
        repository: { get: vi.fn(async () => task) },
        diff,
        merge,
      },
    };
    try {
      await expect(
        executeExternalAgentCliCommand(diffFixture.context, {
          createRuntime: () => runtime as never,
        }),
      ).resolves.toBe(0);
      await expect(
        executeExternalAgentCliCommand(mergeFixture.context, {
          createRuntime: () => runtime as never,
        }),
      ).resolves.toBe(0);
      expect(diff).toHaveBeenCalledWith('task-1', 'owner', 'main', 'workspace-a');
      expect(merge).toHaveBeenCalledWith('task-1', 'owner', 'review-1', 'main', 'workspace-a');
    } finally {
      diffFixture.runtime.dispose();
      mergeFixture.runtime.dispose();
    }
  });
});
