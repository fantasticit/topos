import { describe, expect, it } from 'vitest';

import { runContribution } from '@topos/plugin-node-api';

import { createPluginContributionRegistry, pluginRunNeedsDelegatedWritableRoots } from '@/index';

const first = { id: '@fixture/first', version: '1.0.0', generation: 1 } as const;
const second = { id: '@fixture/second', version: '1.0.0', generation: 1 } as const;

describe('运行贡献的平台资源需求', () => {
  it('只汇总最终启用集合内的派生写根需求', () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      first,
      'run',
      'first',
      runContribution({
        platformNeeds: { delegatedWritableRoots: true },
        materialize: () => ({}),
      }),
    );
    registry.register(second, 'run', 'second', runContribution({ materialize: () => ({}) }));

    expect(pluginRunNeedsDelegatedWritableRoots(registry, new Set([first.id]))).toBe(true);
    expect(pluginRunNeedsDelegatedWritableRoots(registry, new Set([second.id]))).toBe(false);
    expect(pluginRunNeedsDelegatedWritableRoots(registry, new Set())).toBe(false);
  });
});
