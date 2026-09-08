import { expect, it } from 'vitest';
import { createMcpConnectorRegistry } from '@/connectors/registry.js';
it('外部提供方可独立注册、查找和移除，重复标识及命令被拒绝', () => {
  const registry = createMcpConnectorRegistry();
  const provider = {
    definition: {
      id: 'sample',
      name: '测试连接器',
      description: '测试',
      serverIds: ['managed-sample'],
      setup: { kind: 'oauth' as const, introduction: '授权' },
    },
    commands: ['topos-managed:sample'],
  };
  const release = registry.register('plugin-a', provider);
  expect(registry.list().map((item) => item.definition.id)).toEqual(['sample']);
  expect(registry.byCommand('topos-managed:sample')).toBe(provider);
  expect(() => registry.register('plugin-b', provider)).toThrow();
  expect(() =>
    registry.register('plugin-b', {
      ...provider,
      definition: { ...provider.definition, id: 'different' },
    }),
  ).toThrow();
  release();
  expect(registry.byCommand('topos-managed:sample')).toBeUndefined();
  expect(registry.list()).toEqual([]);
});
