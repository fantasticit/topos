import {
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  type AgentConfig,
  type RunContext,
} from '@topos/core';
import { describe, expect, it } from 'vitest';

import { CONTEXT_BUILTIN_PLUGIN } from '@/builtin-plugin';
import { contextConfigOf } from '@/runtime';
import { runInterceptors } from '@core/composition/interceptors';

describe('context canonical 插件定义', () => {
  it('动态与静态入口使用相同准备阶段和合法顺序，卸载全部摘除', async () => {
    const registrar = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registrar, CONTEXT_BUILTIN_PLUGIN);
    expect(registrar.capabilities[0]?.contribution.environment?.map((item) => item.key)).toEqual([
      'TOPOS_MODEL_CONTEXT_WINDOW',
    ]);
    expect(
      runInterceptors()
        .filter((one) => ['spill', 'context-compaction', 'context-pressure'].includes(one.id))
        .map((one) => one.order),
    ).toEqual([120, 125, 160]);
    expect(runInterceptors().every((one) => one.phase === 'preparation')).toBe(true);
    registrar.dispose();
    expect(
      runInterceptors().filter((one) =>
        ['spill', 'context-compaction', 'context-pressure'].includes(one.id),
      ),
    ).toEqual([]);
  });
  it('运行事实同时决定配置和提示词，桌面兼容旧偏好且模型按当前运行选择', async () => {
    const registrar = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registrar, CONTEXT_BUILTIN_PLUGIN, {
      provenance: 'builtin',
    });
    try {
      const patch = await registrar.runtimeContexts[0]?.contribution.contribute({
        run: {} as RunContext,
        config: { modelName: 'fixture', modelProfileId: 'selected' } as AgentConfig,
        services: {
          hostKind: 'desktop',
          lifecycleId: 'life',
          daemonHealth: () => ({
            state: 'running',
            reason: 'healthy',
            supervision: 'platform',
            pid: 1,
            lastScheduledEpochMs: 1,
          }),
          configuration: (key) => (key === 'desktop' ? { autoCompact: false } : undefined),
          modelProfiles: () => ({
            currentId: null,
            bindings: {},
            secrets: {},
            profiles: [
              {
                id: 'selected',
                displayName: 'fixture',
                model: 'fixture',
                baseUrl: 'http://127.0.0.1',
                fillUsage: [],
                contextWindow: 500,
              },
            ],
          }),
        },
      });
      expect(contextConfigOf(patch ?? {})).toEqual({
        limitTokens: 500,
        limitSource: 'configured',
        mode: 'notify',
        lifecycleId: 'life',
      });
      expect(patch?.promptFlags).toEqual({ compaction: false });
      expect(patch?.toolExtensions).toHaveLength(1);
    } finally {
      registrar.dispose();
    }
  });
  it('一次激活声明属于包身份的完整能力并可按 owner 摘除', async () => {
    const registrar = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registrar, CONTEXT_BUILTIN_PLUGIN, {
      provenance: 'builtin',
    });
    expect(CONTEXT_BUILTIN_PLUGIN.manifest.id).toBe('@topos/plugin-context');
    expect(CONTEXT_BUILTIN_PLUGIN.manifest.registers.tools).toEqual(['blob_read']);
    expect(
      registrar.capabilities.map((one) => ({
        owner: one.pluginId,
        id: one.contribution.id,
      })),
    ).toEqual([{ owner: '@topos/plugin-context', id: 'context' }]);
    expect(registrar.runtimeContexts.map((one) => one.contribution.id)).toEqual([
      'context.runtime',
    ]);
    registrar.disposePlugin('@topos/plugin-context');
    expect(registrar.capabilities).toEqual([]);
    expect(registrar.runtimeContexts).toEqual([]);
    expect(registrar.promptDirectories).toEqual([]);
  });
});
