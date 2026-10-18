import { describe, expect, it, vi } from 'vitest';

import { createExternalAgentPort } from '@/surface/data/port.js';
import { bridgeClient, type HostBridge } from '@test/surface/support/bridge-client.js';

const OWNER = '@fixture/external-owner';
const METHODS = [
  'external-agent.list',
  'external-agent.upsert',
  'external-agent.remove',
  'external-agent.context-policy',
  'external-agent.incremental-context',
  'external-agent.binding',
  'external-agent.check',
  'external-agent.tasks',
  'external-agent.inspect',
  'external-agent.logs',
  'external-agent.input',
  'external-agent.diff',
  'external-agent.merge',
  'external-agent.cancel',
  'external-agent.handoffs-pause',
  'external-agent.continuation-pause',
  'external-agent.resume-pending',
] as const;

describe('外部 Agent 控制面由动态 owner 提供', () => {
  it('检查与运行分别申请对应的程序授权', async () => {
    const call = vi.fn(async () => ({ authorized: true }));
    const port = createExternalAgentPort({
      call,
      callControl: async () => ({}),
      subscribe: () => () => undefined,
    });
    await expect(
      port.authorize?.(
        {
          id: 'codex',
          name: 'Codex',
          provider: 'codex',
          command: '/usr/local/bin/codex',
          enabled: true,
        },
        'check',
      ),
    ).resolves.toBe(true);
    expect(call).toHaveBeenCalledWith('process-grants.authorize', {
      requests: [
        {
          requestId: 'external-profile-check',
          executableId: 'codex',
          command: '/usr/local/bin/codex',
        },
      ],
    });
    await port.authorize?.(
      {
        id: 'codex',
        name: 'Codex',
        provider: 'codex',
        command: '/usr/local/bin/codex',
        enabled: true,
      },
      'run',
    );
    expect(call).toHaveBeenLastCalledWith('process-grants.authorize', {
      requests: [
        {
          requestId: 'external-task-runtime',
          executableId: 'codex',
          command: '/usr/local/bin/codex',
        },
        { requestId: 'external-task-runtime', executableId: 'git', command: 'git' },
      ],
    });
  });

  it.each(['check', 'run'] as const)(
    '%s 授权的缺省程序名无法预览时改用插件声明的随包路径重试',
    async (purpose) => {
      const call = vi
        .fn()
        .mockRejectedValueOnce(new Error('missing executable'))
        .mockResolvedValueOnce({ authorized: true });
      const port = createExternalAgentPort({
        call,
        callControl: async () => ({}),
        subscribe: () => () => undefined,
      });
      await expect(
        port.authorize?.(
          { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
          purpose,
        ),
      ).resolves.toBe(true);
      expect(call).toHaveBeenCalledTimes(2);
      expect(call).toHaveBeenLastCalledWith('process-grants.authorize', {
        requests: [
          {
            requestId: purpose === 'check' ? 'external-profile-check' : 'external-task-runtime',
            executableId: 'codex',
            command:
              '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
          },
          ...(purpose === 'run'
            ? [{ requestId: 'external-task-runtime', executableId: 'git', command: 'git' }]
            : []),
        ],
      });
    },
  );

  it('配置、绑定与任务读取只经 plugin.list 发现 owner 并走 plugin.call', async () => {
    const call = vi.fn(async (method: string, params?: unknown) => {
      if (method === 'plugin.list') {
        return [{ id: OWNER, controls: [...METHODS] }];
      }
      if (method === 'plugin.call') {
        const request = params as { readonly method: string };
        if (request.method === 'external-agent.list') {
          return { profiles: [], checks: [] };
        }
        return request.method === 'external-agent.binding' ? null : {};
      }
      throw new Error(`出现旧顶层调用：${method}`);
    });
    const port = createExternalAgentPort(
      bridgeClient({ call } as unknown as HostBridge),
      'workspace',
    );
    if (port === undefined || port.inspect === undefined || port.input === undefined) {
      throw new Error('测试 bridge 应创建 port。');
    }

    await port.list();
    await port.upsert({
      id: 'fixture',
      name: 'Fixture',
      provider: 'codex',
      command: 'fixture',
      enabled: true,
    });
    await port.remove('fixture');
    await port.setContextPolicy?.({
      enabled: true,
      warnRatio: 0.7,
      rotateRatio: 0.85,
      maxTurns: 3,
    });
    await port.setIncrementalContext?.(false);
    await expect(port.binding('session')).resolves.toBeNull();
    await expect(port.check('fixture')).resolves.toEqual({});
    await expect(port.tasks('session')).resolves.toEqual({});
    await expect(port.inspect('session', 'task')).resolves.toEqual({});
    await expect(port.logs('session', 'task', 3)).resolves.toEqual({});
    await expect(port.input('session', 'task', 'instruction')).resolves.toEqual({});
    await expect(port.diff('session', 'task', 'main')).resolves.toEqual({});
    await expect(port.merge('session', 'task', 'review', 'main')).resolves.toEqual({});
    await expect(port.cancel('session', 'task')).resolves.toBeUndefined();
    await expect(port.pauseHandoffs?.('session', 'task', true)).resolves.toBeUndefined();
    await expect(port.pauseContinuation?.('session', 'task', false)).resolves.toBeUndefined();
    await expect(port.resumePending?.('session', 'task', 'instruction')).resolves.toBeUndefined();

    expect(call.mock.calls.filter(([method]) => method === 'plugin.list')).toHaveLength(1);
    expect(
      call.mock.calls
        .filter(([method]) => method === 'plugin.call')
        .map(([, params]) => params as { readonly pluginId: string; readonly method: string })
        .map(({ pluginId, method }) => ({ pluginId, method })),
    ).toEqual(METHODS.map((method) => ({ pluginId: OWNER, method })));
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: OWNER,
      method: 'external-agent.tasks',
      params: { workspaceId: 'workspace', sessionId: 'session' },
    });
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: OWNER,
      method: 'external-agent.merge',
      params: {
        workspaceId: 'workspace',
        sessionId: 'session',
        taskId: 'task',
        fingerprint: 'review',
        targetBranch: 'main',
      },
    });
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: OWNER,
      method: 'external-agent.logs',
      params: { workspaceId: 'workspace', sessionId: 'session', taskId: 'task', after: 3 },
    });
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: OWNER,
      method: 'external-agent.inspect',
      params: { workspaceId: 'workspace', sessionId: 'session', taskId: 'task' },
    });
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: OWNER,
      method: 'external-agent.input',
      params: {
        workspaceId: 'workspace',
        sessionId: 'session',
        taskId: 'task',
        instructionId: 'instruction',
      },
    });
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: OWNER,
      method: 'external-agent.resume-pending',
      params: {
        workspaceId: 'workspace',
        sessionId: 'session',
        taskId: 'task',
        instructionId: 'instruction',
        confirmed: true,
      },
    });
  });
});
