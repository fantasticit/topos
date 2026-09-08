import { expect, it } from 'vitest';
import { createMcpConnectorRegistry } from '@/connectors/registry.js';
import type { McpConnectorProvider } from '@/connectors/types.js';
it('外部提供方可独立注册、查找和移除，重复标识及命令被拒绝', () => {
  const registry = createMcpConnectorRegistry();
  const provider: McpConnectorProvider = {
    definition: {
      id: 'sample',
      name: '测试连接器',
      description: '测试',
      serverIds: ['managed-sample'],
      setup: { kind: 'oauth' as const, introduction: '授权' },
    },
    commands: ['topos-managed:sample'],
    createDraft: () => ({
      id: 'managed-sample',
      name: '测试连接器',
      toolApproval: 'ask',
      transport: 'stdio',
      command: 'topos-managed:sample',
    }),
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

it('兼容旧版流程声明并拒绝无法呈现的凭据声明', () => {
  const registry = createMcpConnectorRegistry();
  const legacyFlow = {
    definition: {
      id: 'legacy-flow',
      name: '旧版连接器',
      description: '测试',
      serverIds: ['managed-legacy'],
      setup: { kind: 'flow', introduction: '授权' },
    },
    commands: ['topos-managed:legacy-flow'],
    createSetup: () => ({
      start: async () => ({ id: 'setup', phase: 'ready' }),
      status: () => undefined,
      cancel: async () => undefined,
      stop: () => undefined,
    }),
  } as unknown as McpConnectorProvider;
  expect(() => registry.register('plugin-a', legacyFlow)).not.toThrow();

  const invalidCredentials = {
    ...legacyFlow,
    definition: {
      ...legacyFlow.definition,
      id: 'invalid-credentials',
      setup: { kind: 'credentials', introduction: '填写凭据', fields: [] },
    },
    commands: ['topos-managed:invalid-credentials'],
    createDraft: () => ({ servers: [] }),
  } as unknown as McpConnectorProvider;
  expect(() => registry.register('plugin-b', invalidCredentials)).toThrow('连接器声明无效');
});

it('拒绝未知的接入视图类型', () => {
  const registry = createMcpConnectorRegistry();
  const provider = {
    definition: {
      id: 'unknown-view',
      name: '未知连接器',
      description: '测试',
      serverIds: ['managed-unknown'],
      setup: { kind: 'unknown', introduction: '授权' },
    },
    commands: ['topos-managed:unknown-view'],
  } as unknown as McpConnectorProvider;
  expect(() => registry.register('plugin-a', provider)).toThrow('连接器声明无效');
});
