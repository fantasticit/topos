import { describe, expect, it, vi } from 'vitest';

import { createExternalAgentPort } from '@/features/external-agent/data/port.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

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
] as const;

describe('外部 Agent 配置由动态 owner 提供', () => {
  it('配置与绑定查询只经 plugin.list 发现 owner 并走 plugin.call', async () => {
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
    const port = createExternalAgentPort({ call } as unknown as HostBridge, 'workspace');
    if (port === undefined) {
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
  });
});
