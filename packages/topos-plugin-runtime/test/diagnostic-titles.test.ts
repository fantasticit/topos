import { expect, it } from 'vitest';
import { createPluginContributionRegistry } from '@/contribution-registry.js';
import { materializePluginDiagnostics } from '@/agent-contributions.js';

it('失败结果保留贡献声明标题，不使用内部注册键', async () => {
  const registry = createPluginContributionRegistry();
  const plugin = { id: '@fixture/one', version: '1', generation: 1 };
  const declared = { title: '扩展检查甲' };
  registry.register(plugin, 'diagnostic', 'missing', declared);
  registry.register(plugin, 'diagnostic', 'throws', {
    ...declared,
    probe() {
      throw new Error('不可读取');
    },
  });
  const result = await materializePluginDiagnostics(registry, {
    runtime: {} as never,
    userId: 'u1',
    workspaceId: 'w1',
  });
  expect(result.map((item) => item.title)).toEqual([declared.title, declared.title]);
  expect(result.map((item) => item.status)).toEqual(['failed', 'failed']);
});
