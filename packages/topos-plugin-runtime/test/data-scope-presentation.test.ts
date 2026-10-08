/**
 * 生命周期上下文里的会话呈现端口（U18）：身份由平台按贡献记录填写，代不在运行即拒绝。
 */
import { describe, expect, it, vi } from 'vitest';

import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import type {
  PluginIdentity,
  PluginLifecycleContribution,
  PluginSessionPresenter,
} from '@topos/plugin-node-api';

import { createPluginContributionRegistry, createPluginDataScopeRuntime } from '@/index.js';

const OWNER: PluginIdentity = { id: '@fixture/presenter', version: '1.0.0', generation: 1 };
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
  const seen = new Map<string, PluginSessionPresenter | undefined>();
  for (const plugin of [OWNER, OTHER]) {
    const lifecycle: PluginLifecycleContribution = {
      openUser(context) {
        seen.set(plugin.id, context.presentation);
        return { close() {} };
      },
    };
    registry.beginActivation(plugin, manifestOf(plugin.id));
    registry.register(plugin, 'lifecycle', 'main', lifecycle);
    await registry.completeActivation(plugin);
  }
  const calls: { plugin: PluginIdentity; sessionId: string }[] = [];
  const sessionPresenter = vi.fn((plugin: PluginIdentity): PluginSessionPresenter => ({
    async present(target) {
      calls.push({ plugin, sessionId: target.sessionId });
    },
  }));
  return { registry, seen, calls, sessionPresenter };
}

const TARGET = { sessionId: 's1', workspaceId: 'w1' };
const FRAME = { type: 'notice', level: 'info', message: '帧' } as const;

describe('生命周期上下文签发会话呈现端口', () => {
  it('每个插件拿到按自己身份签发的端口；组合根不接执行体时不签发', async () => {
    const { registry, seen, calls, sessionPresenter } = await fixture();
    const user = await createPluginDataScopeRuntime(registry, { sessionPresenter }).openUser({
      id: 'u1',
      platform: {},
    });
    try {
      await seen.get(OWNER.id)!.present(TARGET, [FRAME]);
      await seen.get(OTHER.id)!.present(TARGET, [FRAME]);
      expect(calls.map((call) => call.plugin.id)).toEqual([OWNER.id, OTHER.id]);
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

  it('该代排空之后，残留端口的调用以 PLUGIN_PRESENTATION_UNAVAILABLE 拒绝', async () => {
    const { registry, seen, calls, sessionPresenter } = await fixture();
    const user = await createPluginDataScopeRuntime(registry, { sessionPresenter }).openUser({
      id: 'u1',
      platform: {},
    });
    const stale = seen.get(OWNER.id)!;
    await registry.drain(OWNER);

    await expect(stale.present(TARGET, [FRAME])).rejects.toMatchObject({
      code: 'PLUGIN_PRESENTATION_UNAVAILABLE',
    });
    expect(calls).toEqual([]);
    await user.close();
  });
});
