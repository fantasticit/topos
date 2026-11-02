import type { ToposPluginManifest } from '@topos/plugin-contract';
import {
  runContribution,
  type AuxiliaryModelBindingAccess,
  type PluginAuxiliaryModelAccess,
} from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  createPluginContributionRegistry,
  materializePluginRunContributions,
  planPluginRunPreparations,
} from '@/index.js';

function manifest(id: string, slots: readonly string[]): ToposPluginManifest {
  return {
    id,
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: id,
      title: id,
      description: id,
      defaultEnabled: true,
      dependencies: [],
      requires: [],
      modelSlots: slots.map((key) => ({ key })),
    },
    declares: {
      tools: [],
      prompts: [],
      controls: [],
      surfaces: [],
      appActions: [],
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  };
}

function runContext() {
  return {
    workspace: {} as never,
    experts: {} as never,
    expertPackages: [],
    model: {},
    policy: {},
  };
}

async function activateRun(
  registry: ReturnType<typeof createPluginContributionRegistry>,
  plugin: { readonly id: string; readonly version: string; readonly generation: number },
  slots: readonly string[],
  materialize: Parameters<typeof runContribution>[0]['materialize'],
  prepare?: Parameters<typeof runContribution>[0]['prepare'],
  auxiliaryModelSlots: readonly string[] = slots,
): Promise<void> {
  registry.beginActivation(plugin, manifest(plugin.id, slots));
  registry.register(
    plugin,
    'run',
    'main',
    runContribution({
      materialize,
      auxiliaryModelSlots,
      ...(prepare === undefined ? {} : { prepare }),
    }),
  );
  await registry.completeActivation(plugin);
}

describe('owner-scoped 辅助模型调用面', () => {
  it('同一 owner 的每条 run contribution 只能访问自己显式消费的槽', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/shared-owner', version: '1.0.0', generation: 1 };
    const seen = new Map<string, PluginAuxiliaryModelAccess | undefined>();
    const prepared = new Map<string, PluginAuxiliaryModelAccess | undefined>();
    registry.beginActivation(plugin, manifest(plugin.id, ['shared.first', 'shared.second']));
    for (const [id, key] of [
      ['first', 'shared.first'],
      ['second', 'shared.second'],
    ] as const) {
      registry.register(
        plugin,
        'run',
        id,
        runContribution({
          auxiliaryModelSlots: [key],
          materialize({ auxiliaryModels }) {
            seen.set(id, auxiliaryModels);
            return {};
          },
          prepare({ auxiliaryModels }) {
            prepared.set(id, auxiliaryModels);
            return undefined;
          },
        }),
      );
    }
    await registry.completeActivation(plugin);
    const embedding = vi.fn((key: string) => ({
      id: key,
      embed: async (texts: readonly string[]) => texts.map(() => [1]),
    }));
    const access = {
      bind: () => undefined,
      embedding,
      completePrompt: vi.fn(() => undefined),
    } satisfies AuxiliaryModelBindingAccess;

    await materializePluginRunContributions(registry, runContext(), undefined, access);

    expect(seen.get('first')?.embedding('shared.second')).toBeUndefined();
    expect(seen.get('second')?.embedding('shared.first')).toBeUndefined();
    expect(embedding).not.toHaveBeenCalled();
    expect(seen.get('first')?.embedding('shared.first')?.id).toBe('shared.first');
    expect(seen.get('second')?.embedding('shared.second')?.id).toBe('shared.second');
    expect(embedding.mock.calls.map(([key]) => key)).toEqual(['shared.first', 'shared.second']);

    embedding.mockClear();
    await planPluginRunPreparations(
      registry,
      {
        ...runContext(),
        sessionId: 's1',
        environment: {},
        input: async () => ({ outcome: 'unavailable' }),
        signal: new AbortController().signal,
      },
      undefined,
      access,
    );
    expect(prepared.get('first')?.embedding('shared.second')).toBeUndefined();
    expect(prepared.get('second')?.embedding('shared.first')).toBeUndefined();
    expect(embedding).not.toHaveBeenCalled();
  });

  it('两个插件各自只看见 manifest 声明槽，运行时 facade 不泄漏 resolve 或密钥', async () => {
    const registry = createPluginContributionRegistry();
    const first = { id: '@fixture/first', version: '1.0.0', generation: 1 };
    const second = { id: '@fixture/second', version: '1.0.0', generation: 1 };
    const seen = new Map<string, PluginAuxiliaryModelAccess | undefined>();
    await activateRun(
      registry,
      first,
      ['first.embedding', 'first.prompt'],
      ({ auxiliaryModels }) => {
        seen.set(first.id, auxiliaryModels);
        return {};
      },
    );
    await activateRun(registry, second, ['second.embedding'], ({ auxiliaryModels }) => {
      seen.set(second.id, auxiliaryModels);
      return {};
    });
    const embedding = vi.fn((key: string) => ({
      id: `embedding:${key}`,
      embed: async (texts: readonly string[]) => texts.map(() => [1]),
    }));
    const completePrompt = vi.fn((key: string) => async (prompt: string) => `${key}:${prompt}`);
    const access: AuxiliaryModelBindingAccess = {
      bind: () => undefined,
      embedding,
      completePrompt,
    };

    await materializePluginRunContributions(registry, runContext(), undefined, access);

    const firstAccess = seen.get(first.id)!;
    const secondAccess = seen.get(second.id)!;
    expect(Object.keys(firstAccess).sort()).toEqual(['bind', 'completePrompt', 'embedding']);
    expect('resolve' in firstAccess).toBe(false);
    expect('apiKey' in firstAccess).toBe(false);
    expect(firstAccess.embedding('second.embedding')).toBeUndefined();
    expect(firstAccess.embedding('unknown')).toBeUndefined();
    expect(secondAccess.completePrompt('first.prompt')).toBeUndefined();
    await expect(firstAccess.embedding('first.embedding')?.embed(['甲'])).resolves.toEqual([[1]]);
    await expect(firstAccess.completePrompt('first.prompt')?.('整理')).resolves.toBe(
      'first.prompt:整理',
    );
    expect(secondAccess.embedding('second.embedding')?.id).toBe('embedding:second.embedding');
    expect(embedding.mock.calls.map(([key]) => key)).toEqual([
      'first.embedding',
      'second.embedding',
    ]);
    expect(completePrompt.mock.calls.map(([key]) => key)).toEqual(['first.prompt']);
  });

  it('prepare 收到同一套 owner 裁剪，未声明槽不会触达组合根 access', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/preparation', version: '1.0.0', generation: 1 };
    const embedding = vi.fn(() => undefined);
    await activateRun(
      registry,
      plugin,
      ['preparation.embedding'],
      () => ({}),
      ({ auxiliaryModels }) => {
        expect(auxiliaryModels?.embedding('foreign.embedding')).toBeUndefined();
        expect(auxiliaryModels?.embedding('preparation.embedding')).toBeUndefined();
        return undefined;
      },
    );
    const access = {
      bind: () => undefined,
      embedding,
      completePrompt: vi.fn(() => undefined),
    } satisfies AuxiliaryModelBindingAccess;

    await planPluginRunPreparations(
      registry,
      {
        ...runContext(),
        sessionId: 's1',
        environment: {},
        input: async () => ({ outcome: 'unavailable' }),
        signal: new AbortController().signal,
      },
      undefined,
      access,
    );

    expect(embedding).toHaveBeenCalledTimes(1);
    expect(embedding).toHaveBeenCalledWith('preparation.embedding', undefined);
  });

  it('旧 facade 与已取得的端口在 revoke 后失效，跨 await 漂移也在返回前拒绝', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/generation', version: '1.0.0', generation: 1 };
    let facade: PluginAuxiliaryModelAccess | undefined;
    await activateRun(registry, plugin, ['generation.model'], ({ auxiliaryModels }) => {
      facade = auxiliaryModels;
      return {};
    });
    let finishEmbedding!: () => void;
    const embeddingPending = new Promise<void>((resolve) => {
      finishEmbedding = resolve;
    });
    const access = {
      bind: () => undefined,
      embedding: vi.fn(() => ({
        id: 'generation',
        async embed() {
          await embeddingPending;
          return [[1]];
        },
      })),
      completePrompt: vi.fn(() => async (prompt: string) => prompt),
    } satisfies AuxiliaryModelBindingAccess;

    await materializePluginRunContributions(registry, runContext(), undefined, access);
    const retainedFacade = facade!;
    const port = retainedFacade.embedding('generation.model')!;
    const completion = retainedFacade.completePrompt('generation.model')!;
    const inFlight = port.embed(['甲']);
    await registry.drain(plugin);
    finishEmbedding();

    await expect(inFlight).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    expect(() => retainedFacade.embedding('generation.model')).toThrow(
      expect.objectContaining({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' }),
    );
    await expect(port.embed(['乙'])).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    await expect(completion('继续')).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
  });
});

it('自有协议调用器只绑定声明的槽，撤销前后都检查代有效性', async () => {
  const registry = createPluginContributionRegistry();
  const plugin = { id: '@fixture/custom', version: '1.0.0', generation: 1 };
  let facade: PluginAuxiliaryModelAccess | undefined;
  await activateRun(
    registry,
    plugin,
    ['custom.owned', 'custom.unclaimed'],
    ({ auxiliaryModels }) => {
      facade = auxiliaryModels;
      return {};
    },
    undefined,
    ['custom.owned'],
  );
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const binding = { profile: {} as never, apiKey: 'owned-key' };
  const boundKeys: string[] = [];
  const bind: AuxiliaryModelBindingAccess['bind'] = (key, adapter) => {
    boundKeys.push(key);
    return (request, signal) => adapter(binding, request, signal);
  };
  await materializePluginRunContributions(registry, runContext(), undefined, {
    bind,
    embedding: () => undefined,
    completePrompt: () => undefined,
  });
  const adapter = vi.fn(async (_binding: unknown, input: string) => {
    await pending;
    return input;
  });
  expect(facade!.bind('other.slot', adapter)).toBeUndefined();
  expect(facade!.bind('custom.unclaimed', adapter)).toBeUndefined();
  expect(boundKeys).toEqual([]);
  const call = facade!.bind('custom.owned', adapter)!;
  const inFlight = call('one');
  await registry.drain(plugin);
  finish();
  await expect(inFlight).rejects.toMatchObject({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' });
  await expect(call('two')).rejects.toMatchObject({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' });
  expect(adapter).toHaveBeenCalledTimes(1);
  expect(() => facade!.bind('custom.owned', adapter)).toThrow();
});
