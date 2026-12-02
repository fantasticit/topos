/**
 * 运行附件的插件间调用端口：按每个运行贡献的所属插件这一代签发；组合根不给就没有；调用方塞进
 * 上下文的端口一律剥掉，附件只能拿到为自己签发的那一个。
 */
import { describe, expect, it } from 'vitest';

import {
  runContribution,
  type PluginIdentity,
  type PluginPeerAccess,
} from '@topos/plugin-node-api';

import { activatePluginRunContributions, createPluginContributionRegistry } from '@/index.js';

const ONE: PluginIdentity = { id: '@fixture/one', version: '1.0.0', generation: 1 };
const TWO: PluginIdentity = { id: '@fixture/two', version: '1.0.0', generation: 3 };

function registryRecording(seen: Map<string, PluginPeerAccess | undefined>) {
  const registry = createPluginContributionRegistry();
  for (const plugin of [ONE, TWO]) {
    registry.register(
      plugin,
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: async ({ config, peers }) => {
          seen.set(plugin.id, peers);
          return { config, close: () => undefined };
        },
      }),
    );
  }
  return registry;
}

const CONTEXT = {
  run: {} as never,
  config: {},
  environment: {},
  input: async () => ({ outcome: 'unavailable' as const }),
  events: () => undefined,
};

function portFor(plugin: PluginIdentity): PluginPeerAccess {
  return { call: async () => plugin } as unknown as PluginPeerAccess;
}

describe('运行附件的插件间调用端口', () => {
  it('按每个贡献的所属插件这一代签发', async () => {
    const seen = new Map<string, PluginPeerAccess | undefined>();
    const issued: PluginIdentity[] = [];
    const attached = await activatePluginRunContributions(
      registryRecording(seen),
      CONTEXT,
      undefined,
      (plugin) => (issued.push(plugin), portFor(plugin)),
    );
    expect(issued).toEqual([ONE, TWO]);
    expect(await seen.get(ONE.id)?.call('x', 'y')).toEqual(ONE);
    expect(await seen.get(TWO.id)?.call('x', 'y')).toEqual(TWO);
    await attached.close();
  });

  it('组合根不给即没有端口；调用方塞进上下文的端口被剥掉', async () => {
    const seen = new Map<string, PluginPeerAccess | undefined>();
    const smuggled = portFor({ id: '@fixture/other', version: '0.0.1', generation: 1 });
    const attached = await activatePluginRunContributions(registryRecording(seen), {
      ...CONTEXT,
      peers: smuggled,
    } as never);
    expect(seen.get(ONE.id)).toBeUndefined();
    expect(seen.get(TWO.id)).toBeUndefined();
    await attached.close();
  });
});
