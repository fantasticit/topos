import { sessionPolicyContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { expect, it } from 'vitest';

import { openWorkspace, withHost } from '@/../test/support.js';

it('提交会话时经过通用插件策略贡献', async () => {
  const registry = createPluginContributionRegistry();
  registry.register(
    { id: '@fixture/session-policy', version: '1.0.0', generation: 1 },
    'session-policy',
    'main',
    sessionPolicyContribution({
      resolve: () => {
        throw new Error('会话策略贡献已执行');
      },
    }),
  );

  await withHost(
    async (host) => {
      await openWorkspace(host);
      await host.createSession('policy-session', 'w1');

      await expect(host.submit('policy-session', '执行任务', 'workspace-write')).rejects.toThrow(
        '会话策略贡献已执行',
      );
    },
    { pluginContributions: registry },
  );
});
