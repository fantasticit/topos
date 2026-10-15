import { describe, expect, it } from 'vitest';

import { createPluginContributionRegistry, materializePluginSessionPolicy } from '@/index.js';

const CONTEXT = {
  runtime: {} as never,
  userId: 'local',
  session: { sessionId: 's1', workspaceId: 'w1' },
  requested: { sandboxMode: 'workspace-write' as const, modelProfileId: 'caller' },
};

describe('会话提交策略', () => {
  it('使用唯一认领会话的插件策略，未认领时保持调用方请求', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/policy', version: '1.0.0', generation: 1 },
      'session-policy',
      'main',
      {
        resolve: ({ session }: typeof CONTEXT) =>
          session.sessionId === 's1'
            ? { sandboxMode: 'read-only' as const, modelProfileId: 'fixed' }
            : undefined,
      },
    );

    await expect(materializePluginSessionPolicy(registry, CONTEXT)).resolves.toEqual({
      sandboxMode: 'read-only',
      modelProfileId: 'fixed',
    });
    await expect(
      materializePluginSessionPolicy(registry, {
        ...CONTEXT,
        session: { ...CONTEXT.session, sessionId: 'ordinary' },
      }),
    ).resolves.toEqual(CONTEXT.requested);
  });

  it('两个插件同时认领会话时拒绝，不按激活顺序覆盖', async () => {
    const registry = createPluginContributionRegistry();
    for (const id of ['@fixture/one', '@fixture/two']) {
      registry.register({ id, version: '1.0.0', generation: 1 }, 'session-policy', 'main', {
        resolve: () => ({ sandboxMode: 'read-only' as const }),
      });
    }

    await expect(materializePluginSessionPolicy(registry, CONTEXT)).rejects.toThrow(
      'DUPLICATE_SESSION_POLICY',
    );
  });
});
