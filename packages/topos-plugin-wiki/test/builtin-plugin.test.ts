import {
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  EMPTY_MODEL_DOC,
  type AgentConfig,
  type RunContext,
} from '@topos/core';
import { describe, expect, it } from 'vitest';

import { WIKI_BUILTIN_PLUGIN } from '@/builtin-plugin';

describe('wiki canonical 插件定义', () => {
  it('运行配置、工具与提示词同次出现；图像能力是可降级的软依赖', async () => {
    const registrar = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registrar, WIKI_BUILTIN_PLUGIN);
    const contribution = registrar.runtimeContexts[0]?.contribution;
    const base = {
      run: {} as RunContext,
      config: {} as AgentConfig,
      services: {
        daemonHealth: () =>
          ({
            state: 'running',
            reason: 'healthy',
            supervision: 'platform',
            pid: 1,
            lastScheduledEpochMs: 1,
          }) as const,
        modelProfiles: () => EMPTY_MODEL_DOC,
        capabilityEnabled: () => true,
      },
    };
    const absent = await contribution?.contribute(base);
    expect(absent?.extensions).toEqual({ 'topos.wiki': { imageUnderstanding: false } });
    expect(absent?.toolExtensions).toHaveLength(1);
    expect(absent?.promptFlags).toEqual({ wiki: true });
    const modelProfiles = () => ({
      ...EMPTY_MODEL_DOC,
      bindings: { 'topos.image-understanding': 'bound' },
      profiles: [
        {
          id: 'bound',
          displayName: 'fixture',
          model: 'fixture',
          baseUrl: 'http://127.0.0.1',
          fillUsage: [],
        },
      ],
      secrets: { bound: 'secret' },
    });
    const enabled = await contribution?.contribute({
      ...base,
      services: { ...base.services, modelProfiles },
    });
    expect(enabled?.extensions).toEqual({ 'topos.wiki': { imageUnderstanding: true } });
    const disabled = await contribution?.contribute({
      ...base,
      services: { ...base.services, modelProfiles, capabilityEnabled: () => false },
    });
    expect(disabled?.extensions).toEqual(absent?.extensions);
    expect(registrar.commands.map((one) => one.command.name)).toEqual(['wiki']);
    registrar.dispose();
    expect(registrar.commands).toEqual([]);
  });
  it('一次激活声明属于包身份的完整能力并可按 owner 摘除', async () => {
    const registrar = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registrar, WIKI_BUILTIN_PLUGIN);
    expect(WIKI_BUILTIN_PLUGIN.manifest.id).toBe('@topos/plugin-wiki');
    expect(WIKI_BUILTIN_PLUGIN.manifest.registers.tools).toEqual([
      'wiki_init',
      'wiki_ingest',
      'wiki_organize',
      'wiki_status',
    ]);
    expect(
      registrar.capabilities.map((one) => ({
        owner: one.pluginId,
        id: one.contribution.id,
      })),
    ).toEqual([{ owner: '@topos/plugin-wiki', id: 'wiki' }]);
    expect(registrar.runtimeContexts.map((one) => one.contribution.id)).toEqual(['wiki.runtime']);
    registrar.disposePlugin('@topos/plugin-wiki');
    expect(registrar.capabilities).toEqual([]);
    expect(registrar.runtimeContexts).toEqual([]);
    expect(registrar.promptDirectories).toEqual([]);
  });
});
