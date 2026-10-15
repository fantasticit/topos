/**
 * 生命周期上下文里的插件间 control 调用端口（G3 / U10 的运行期一半，硬切 C3a 接线）。
 *
 * 授权判据与 control 上下文里那一份是同一个 `createPluginPeerAccess`：组合根只提供目标侧
 * 执行体，调用方身份由平台按生命周期贡献的确切 generation 填写。
 */
import { describe, expect, it, vi } from 'vitest';

import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import type {
  PluginIdentity,
  PluginLifecycleContribution,
  PluginPeerAccess,
} from '@topos/plugin-node-api';

import {
  createPluginContributionRegistry,
  createPluginDataScopeRuntime,
  type OwnedPluginContribution,
} from '@/index.js';

const CALLER: PluginIdentity = { id: '@fixture/peer-caller', version: '1.0.0', generation: 1 };
const TARGET: PluginIdentity = { id: '@fixture/peer-target', version: '1.0.0', generation: 1 };

function manifestOf(
  id: string,
  options: {
    readonly dependsOn?: readonly string[];
    readonly controls?: readonly string[];
    readonly lifecycle?: boolean;
  } = {},
): ToposPluginManifest {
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
          dependencies: (options.dependsOn ?? []).map((dependency) => ({
            id: dependency,
            range: '^1.0.0',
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
          lifecycles: options.lifecycle === true ? [{ id: 'main' }] : [],
        },
      },
    }),
  );
}

async function fixture(options: { readonly dependsOn?: readonly string[] } = {}) {
  const registry = createPluginContributionRegistry();
  registry.beginActivation(TARGET, manifestOf(TARGET.id, { controls: ['target.read'] }));
  registry.register(TARGET, 'control', 'target.read', { methods: ['target.read'] });
  await registry.completeActivation(TARGET);
  const seen: { peers?: PluginPeerAccess | undefined }[] = [];
  const lifecycle: PluginLifecycleContribution = {
    openUser(context) {
      seen.push({ peers: context.peers });
      return { close() {} };
    },
  };
  registry.beginActivation(
    CALLER,
    manifestOf(CALLER.id, { dependsOn: options.dependsOn ?? [TARGET.id], lifecycle: true }),
  );
  registry.register(CALLER, 'lifecycle', 'main', lifecycle);
  await registry.completeActivation(CALLER);
  const invoke = vi.fn(
    async (
      record: OwnedPluginContribution,
      method: string,
      params: Readonly<Record<string, unknown>>,
      _signal: AbortSignal,
    ) => ({ owner: record.plugin.id, method, params }),
  );
  return { registry, invoke, seen };
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { readonly code?: string }).code;
  }
}

describe('生命周期上下文签发插件间调用端口', () => {
  it('组合根接了目标侧执行体时，钩子拿到绑定本代的端口并经它调到目标', async () => {
    const { registry, invoke, seen } = await fixture();
    const user = await createPluginDataScopeRuntime(registry, { peerInvoker: invoke }).openUser({
      id: 'u1',
      platform: {},
    });
    try {
      const peers = seen[0]?.peers;
      expect(peers).toBeDefined();
      await expect(peers!.call(TARGET.id, 'target.read', { n: 1 })).resolves.toEqual({
        owner: TARGET.id,
        method: 'target.read',
        params: { n: 1 },
      });
      expect(invoke.mock.calls[0]?.[0].plugin).toEqual(TARGET);
    } finally {
      await user.close();
    }
  });

  it('未声明依赖时同样 fail-closed，不进入目标代码', async () => {
    const { registry, invoke, seen } = await fixture({ dependsOn: [] });
    const user = await createPluginDataScopeRuntime(registry, { peerInvoker: invoke }).openUser({
      id: 'u1',
      platform: {},
    });
    try {
      expect(await codeOf(seen[0]!.peers!.call(TARGET.id, 'target.read'))).toBe(
        'PLUGIN_PEER_UNDECLARED',
      );
      expect(invoke).not.toHaveBeenCalled();
    } finally {
      await user.close();
    }
  });

  it('目标清单没声明的方法即使注册了贡献也拒绝', async () => {
    const { registry, invoke, seen } = await fixture();
    registry.register(TARGET, 'control', 'target.hidden', { methods: ['target.hidden'] });
    const user = await createPluginDataScopeRuntime(registry, { peerInvoker: invoke }).openUser({
      id: 'u1',
      platform: {},
    });
    try {
      expect(await codeOf(seen[0]!.peers!.call(TARGET.id, 'target.hidden'))).toBe(
        'PLUGIN_PEER_UNDECLARED',
      );
      expect(invoke).not.toHaveBeenCalled();
    } finally {
      await user.close();
    }
  });

  it('调用方换代后，旧生命周期手里的端口作废', async () => {
    const { registry, invoke, seen } = await fixture();
    const user = await createPluginDataScopeRuntime(registry, { peerInvoker: invoke }).openUser({
      id: 'u1',
      platform: {},
    });
    const peers = seen[0]!.peers!;
    await registry.drain(CALLER);
    try {
      expect(await codeOf(peers.call(TARGET.id, 'target.read'))).toBe('PLUGIN_PEER_UNAVAILABLE');
      expect(invoke).not.toHaveBeenCalled();
    } finally {
      await user.close();
    }
  });

  it('目标排空时在途调用被中止：生命周期端口同样经目标侧在途账本', async () => {
    const { registry, invoke, seen } = await fixture();
    const user = await createPluginDataScopeRuntime(registry, { peerInvoker: invoke }).openUser({
      id: 'u1',
      platform: {},
    });
    let observed: AbortSignal | undefined;
    let release!: (value: unknown) => void;
    invoke.mockImplementationOnce(async (_record, _method, _params, signal) => {
      observed = signal;
      return new Promise((resolve) => {
        release = resolve;
      }) as never;
    });
    try {
      const calling = codeOf(seen[0]!.peers!.call(TARGET.id, 'target.read'));
      await vi.waitFor(() => expect(observed).toBeDefined());
      const draining = registry.drain(TARGET);
      expect(observed?.aborted).toBe(true);
      release('late');
      await draining;
      expect(await calling).toBe('PLUGIN_CONTROL_OUTCOME_UNKNOWN');
    } finally {
      await user.close();
    }
  });

  it('组合根没接执行体时不签发端口', async () => {
    const { registry, seen } = await fixture();
    const user = await createPluginDataScopeRuntime(registry).openUser({ id: 'u1', platform: {} });
    try {
      expect(seen).toHaveLength(1);
      expect(seen[0]?.peers).toBeUndefined();
    } finally {
      await user.close();
    }
  });
});
