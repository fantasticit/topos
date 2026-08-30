import {
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  EMPTY_MODEL_DOC,
  type AgentConfig,
  type RunContext,
} from '@topos/core';
import { describe, expect, it } from 'vitest';

import { IMAGE_UNDERSTANDING_BUILTIN_PLUGIN } from '@/builtin-plugin';
import { IMAGE_UNDERSTANDING_MODEL_SLOT, imageUnderstandingConfigOf } from '@/runtime';

describe('image-understanding canonical 插件定义', () => {
  it('绑定模型后配置与工具同次贡献，并将调用交给注入传输和运行中止信号', async () => {
    const registrar = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registrar, IMAGE_UNDERSTANDING_BUILTIN_PLUGIN);
    const signal = new AbortController().signal;
    let observedSignal: AbortSignal | null | undefined;
    let observedUrl: unknown;
    const patch = await registrar.runtimeContexts[0]?.contribution.contribute({
      run: { signal } as RunContext,
      config: { modelName: 'fixture' } as AgentConfig,
      services: {
        daemonHealth: () => ({
          state: 'running',
          reason: 'healthy',
          supervision: 'platform',
          pid: 1,
          lastScheduledEpochMs: 1,
        }),
        modelProfiles: () => ({
          currentId: null,
          bindings: { [IMAGE_UNDERSTANDING_MODEL_SLOT.key]: 'bound' },
          profiles: [
            {
              id: 'bound',
              displayName: 'fixture',
              model: 'fixture-model',
              baseUrl: 'http://127.0.0.1/v1',
              fillUsage: [],
            },
          ],
          secrets: { bound: 'secret' },
        }),
        fetch: async (url, init) => {
          observedUrl = url;
          observedSignal = init?.signal;
          return new Response(
            JSON.stringify({ choices: [{ message: { content: 'recognized' } }] }),
            { status: 200 },
          );
        },
      },
    });
    expect(patch?.toolExtensions).toHaveLength(1);
    const own = imageUnderstandingConfigOf(patch ?? {});
    expect(own).toBeDefined();
    expect(
      await own?.port.describe({ bytes: new Uint8Array([1]), mediaType: 'image/png' }),
    ).toEqual('recognized');
    expect(observedSignal).toBe(signal);
    expect(observedUrl).toBe('http://127.0.0.1/v1/chat/completions');
    registrar.dispose();
  });
  it('模型槽由本插件声明；未绑定与无模型服务均不贡献运行工具', async () => {
    const registrar = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registrar, IMAGE_UNDERSTANDING_BUILTIN_PLUGIN);
    expect(registrar.capabilities[0]?.contribution.models).toEqual([
      IMAGE_UNDERSTANDING_MODEL_SLOT,
    ]);
    const contribute = registrar.runtimeContexts[0]?.contribution.contribute;
    const base = {
      run: { signal: new AbortController().signal } as RunContext,
      config: { modelName: 'fixture' } as AgentConfig,
    };
    const daemonHealth = () =>
      ({
        state: 'running',
        reason: 'healthy',
        supervision: 'platform',
        pid: 1,
        lastScheduledEpochMs: 1,
      }) as const;
    expect(await contribute?.({ ...base, services: { daemonHealth } })).toEqual({});
    expect(
      await contribute?.({
        ...base,
        services: { daemonHealth, modelProfiles: () => EMPTY_MODEL_DOC },
      }),
    ).toEqual({});
    registrar.dispose();
  });
  it('一次激活声明属于包身份的完整能力并可按 owner 摘除', async () => {
    const registrar = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registrar, IMAGE_UNDERSTANDING_BUILTIN_PLUGIN);
    expect(IMAGE_UNDERSTANDING_BUILTIN_PLUGIN.manifest.id).toBe(
      '@topos/plugin-image-understanding',
    );
    expect(IMAGE_UNDERSTANDING_BUILTIN_PLUGIN.manifest.registers.tools).toEqual(['image_describe']);
    expect(
      registrar.capabilities.map((one) => ({
        owner: one.pluginId,
        id: one.contribution.id,
      })),
    ).toEqual([{ owner: '@topos/plugin-image-understanding', id: 'image-understanding' }]);
    expect(registrar.runtimeContexts.map((one) => one.contribution.id)).toEqual([
      'image-understanding.runtime',
    ]);
    registrar.disposePlugin('@topos/plugin-image-understanding');
    expect(registrar.capabilities).toEqual([]);
    expect(registrar.runtimeContexts).toEqual([]);
    expect(registrar.promptDirectories).toEqual([]);
  });
});
