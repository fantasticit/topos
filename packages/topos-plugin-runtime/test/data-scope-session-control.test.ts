/**
 * 生命周期上下文里的会话控制端口（U19）：身份由平台按贡献记录填写，代不在运行即拒绝。
 */
import { describe, expect, it, vi } from 'vitest';

import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import type {
  PluginIdentity,
  PluginLifecycleContribution,
  PluginSessionControl,
} from '@topos/plugin-node-api';

import { createPluginContributionRegistry, createPluginDataScopeRuntime } from '@/index.js';

const OWNER: PluginIdentity = { id: '@fixture/controller', version: '1.0.0', generation: 1 };
const OTHER: PluginIdentity = { id: '@fixture/bystander', version: '1.0.0', generation: 1 };

function manifestOf(id: string): ToposPluginManifest {
  return parseToposPluginManifest(
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: id.replace(/\W/gu, '-'),
          title: id,
          description: id,
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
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
          lifecycles: [{ id: 'main' }],
        },
      },
    }),
  );
}

async function fixture() {
  const registry = createPluginContributionRegistry();
  const seen = new Map<string, PluginSessionControl | undefined>();
  for (const plugin of [OWNER, OTHER]) {
    const lifecycle: PluginLifecycleContribution = {
      openUser(context) {
        seen.set(plugin.id, context.sessionControl);
        return { close() {} };
      },
    };
    registry.beginActivation(plugin, manifestOf(plugin.id));
    registry.register(plugin, 'lifecycle', 'main', lifecycle);
    await registry.completeActivation(plugin);
  }
  const calls: { plugin: string; method: string }[] = [];
  const sessionControl = vi.fn((plugin: PluginIdentity): PluginSessionControl => {
    const note = (method: string) => calls.push({ plugin: plugin.id, method });
    return {
      adopt: () => note('adopt'),
      owns: () => (note('owns'), true),
      setPhase: () => note('setPhase'),
      ask: async () => (note('ask'), { outcome: 'cancelled' }),
      askPermission: async () => (
        note('askPermission'),
        {
          decision: 'cancelled',
          cause: 'aborted',
          modelText: '',
          input: {},
          recordExecution: async () => 'not-required',
        }
      ),
      tools: () => (
        note('tools'),
        {
          list: async () => [],
          call: async () => ({ status: 'cancelled', result: { ok: false, output: '' } }),
        }
      ),
      onStop: () => (note('onStop'), () => {}),
      publishQueue: () => note('publishQueue'),
      settled: async () => void note('settled'),
    };
  });
  return { registry, seen, calls, sessionControl };
}

const TARGET = { sessionId: 's1', workspaceId: 'w1' };

describe('生命周期上下文签发会话控制端口', () => {
  it('每个插件拿到按自己身份签发的端口；组合根不接执行体时不签发', async () => {
    const { registry, seen, calls, sessionControl } = await fixture();
    const user = await createPluginDataScopeRuntime(registry, { sessionControl }).openUser({
      id: 'u1',
      platform: {},
    });
    try {
      seen.get(OWNER.id)!.setPhase(TARGET, 'running');
      seen.get(OTHER.id)!.publishQueue(TARGET, undefined);
      await seen.get(OWNER.id)!.askPermission(TARGET, {} as never);
      seen.get(OWNER.id)!.tools(TARGET, {} as never);
      expect(calls).toEqual([
        { plugin: OWNER.id, method: 'setPhase' },
        { plugin: OTHER.id, method: 'publishQueue' },
        { plugin: OWNER.id, method: 'askPermission' },
        { plugin: OWNER.id, method: 'tools' },
      ]);
    } finally {
      await user.close();
    }

    const bare = await fixture();
    const plain = await createPluginDataScopeRuntime(bare.registry).openUser({
      id: 'u1',
      platform: {},
    });
    try {
      expect(bare.seen.get(OWNER.id)).toBeUndefined();
    } finally {
      await plain.close();
    }
  });

  it('该代排空之后，残留端口的每个方法都以 PLUGIN_SESSION_CONTROL_UNAVAILABLE 拒绝', async () => {
    const { registry, seen, calls, sessionControl } = await fixture();
    const user = await createPluginDataScopeRuntime(registry, { sessionControl }).openUser({
      id: 'u1',
      platform: {},
    });
    const stale = seen.get(OWNER.id)!;
    await registry.drain(OWNER);

    const attempts: (() => unknown)[] = [
      () => stale.adopt(TARGET),
      () => stale.owns(TARGET),
      () => stale.setPhase(TARGET, 'idle'),
      () => stale.ask(TARGET, { type: 'input', prompt: '确认' } as never),
      () => stale.askPermission(TARGET, {} as never),
      () => stale.tools(TARGET, {} as never),
      () => stale.onStop(TARGET, () => {}),
      () => stale.publishQueue(TARGET, []),
      () => stale.settled(TARGET),
    ];
    for (const attempt of attempts) {
      expect(attempt).toThrow(
        expect.objectContaining({ code: 'PLUGIN_SESSION_CONTROL_UNAVAILABLE' }),
      );
    }
    expect(calls).toEqual([]);
    await user.close();
  });
});
