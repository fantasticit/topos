import { describe, expect, it, vi } from 'vitest';

import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginIdentity } from '@topos/plugin-node-api';

import {
  createPluginContributionRegistry,
  createPluginPeerAccess,
  type OwnedPluginContribution,
  PluginPeerCallError,
} from '@/index.js';

const CALLER: PluginIdentity = { id: '@fixture/caller', version: '0.0.1', generation: 1 };
const TARGET: PluginIdentity = { id: '@fixture/target', version: '0.0.1', generation: 1 };

function manifestOf(
  id: string,
  options: { readonly dependsOn?: readonly string[]; readonly controls?: readonly string[] } = {},
): ToposPluginManifest {
  return parseToposPluginManifest(
    JSON.stringify({
      name: id,
      version: '0.0.1',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: id.replace(/\W/gu, '-'),
          title: id,
          description: `${id} fixture`,
          defaultEnabled: true,
          dependencies: (options.dependsOn ?? []).map((dependency) => ({
            id: dependency,
            range: '0.0.1',
            required: false,
          })),
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: options.controls ?? [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
    }),
  );
}

async function activate(
  registry: ReturnType<typeof createPluginContributionRegistry>,
  plugin: PluginIdentity,
  manifest: ToposPluginManifest,
  controls: readonly string[] = [],
): Promise<void> {
  registry.beginActivation(plugin, manifest);
  for (const method of controls) {
    registry.register(plugin, 'control', method, { methods: [method] });
  }
  await registry.completeActivation(plugin);
}

async function fixture(
  options: {
    readonly dependsOn?: readonly string[];
    readonly targetControls?: readonly string[];
  } = {},
) {
  const registry = createPluginContributionRegistry();
  await activate(
    registry,
    CALLER,
    manifestOf(CALLER.id, { dependsOn: options.dependsOn ?? [TARGET.id] }),
  );
  const controls = options.targetControls ?? ['target.read'];
  await activate(registry, TARGET, manifestOf(TARGET.id, { controls }), controls);
  const invoke = vi.fn(
    async (
      record: OwnedPluginContribution,
      method: string,
      params: Readonly<Record<string, unknown>>,
      _signal: AbortSignal,
    ) => ({ owner: record.plugin.id, method, params }),
  );
  const peers = createPluginPeerAccess({ registry, caller: CALLER, invoke });
  return { registry, invoke, peers };
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { readonly code?: string }).code;
  }
}

describe('插件间 control 调用', () => {
  it('调用方声明了依赖、目标声明了方法时，经目标的 active 贡献执行', async () => {
    const { invoke, peers } = await fixture();

    await expect(peers.call(TARGET.id, 'target.read', { value: 1 })).resolves.toEqual({
      owner: TARGET.id,
      method: 'target.read',
      params: { value: 1 },
    });
    expect(invoke).toHaveBeenCalledOnce();
    expect(invoke.mock.calls[0]?.[0].plugin).toEqual(TARGET);
  });

  it('目标不在调用方依赖声明里时拒绝，不进入目标代码', async () => {
    const { invoke, peers } = await fixture({ dependsOn: [] });

    expect(await codeOf(peers.call(TARGET.id, 'target.read'))).toBe('PLUGIN_PEER_UNDECLARED');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('目标清单未声明的方法即使注册了贡献也拒绝', async () => {
    const { registry, invoke, peers } = await fixture();
    registry.register(TARGET, 'control', 'target.hidden', { methods: ['target.hidden'] });

    expect(await codeOf(peers.call(TARGET.id, 'target.hidden'))).toBe('PLUGIN_PEER_UNDECLARED');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('调用方已换代时拒绝', async () => {
    const { registry, invoke, peers } = await fixture();
    await registry.drain(CALLER);

    expect(await codeOf(peers.call(TARGET.id, 'target.read'))).toBe('PLUGIN_PEER_UNAVAILABLE');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('目标不在 active 时拒绝', async () => {
    const { registry, invoke, peers } = await fixture();
    await registry.drain(TARGET);

    expect(await codeOf(peers.call(TARGET.id, 'target.read'))).toBe('PLUGIN_PEER_UNAVAILABLE');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('目标排空时中止在途调用，之后兑现的结果报告为结果未知', async () => {
    const { registry, invoke, peers } = await fixture();
    let release!: (value: unknown) => void;
    let observed: AbortSignal | undefined;
    invoke.mockImplementationOnce(async (_record, _method, _params, signal) => {
      observed = signal;
      return new Promise((resolve) => {
        release = resolve;
      }) as never;
    });
    const calling = codeOf(peers.call(TARGET.id, 'target.read'));
    await vi.waitFor(() => expect(observed).toBeDefined());

    const draining = registry.drain(TARGET);
    expect(observed?.aborted).toBe(true);
    release('late');
    await draining;
    expect(await calling).toBe('PLUGIN_CONTROL_OUTCOME_UNKNOWN');
  });

  it('调用方自己的中止信号传给目标', async () => {
    const { invoke, peers } = await fixture();
    const caller = new AbortController();
    let observed: AbortSignal | undefined;
    invoke.mockImplementationOnce(async (_record, _method, _params, signal) => {
      observed = signal;
      return {} as never;
    });
    await peers.call(TARGET.id, 'target.read', {}, { signal: caller.signal });
    expect(observed?.aborted).toBe(false);
    caller.abort();
    expect(observed?.aborted).toBe(true);
  });

  it('拒绝错误可被识别', async () => {
    const { peers } = await fixture({ dependsOn: [] });
    await expect(peers.call(TARGET.id, 'target.read')).rejects.toBeInstanceOf(PluginPeerCallError);
  });
});

it('插件间执行体收到绑定调用方身份，参数不能冒充来源', async () => {
  const { invoke, peers } = await fixture();
  await peers.call(TARGET.id, 'target.read', { peerCaller: TARGET });
  expect(invoke).toHaveBeenCalledWith(
    expect.anything(),
    'target.read',
    { peerCaller: TARGET },
    expect.any(AbortSignal),
    CALLER,
  );
  expect(Object.isFrozen((invoke.mock.calls[0] as readonly unknown[])[4])).toBe(true);
});
