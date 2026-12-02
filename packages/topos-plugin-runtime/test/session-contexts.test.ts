/**
 * 会话上下文贡献的平台收集：按注册顺序收齐；抛错、超时、超限、形状不对只丢那一份并记诊断
 * （只含插件身份与原因）；未启用或已不在运行的那一代不被问；声明对账与别的贡献种类同一判据。
 */
import type { WorkspaceContext } from '@topos/core';
import type { ToposPluginManifest } from '@topos/plugin-contract';
import {
  sessionContextContribution,
  type PluginIdentity,
  type PluginSessionContextRequest,
} from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import {
  activatePlugin,
  collectPluginSessionContext,
  createPluginContributionRegistry,
  type PluginSessionContextDroppedNotice,
} from '@/index.js';

const ONE: PluginIdentity = { id: '@fixture/one', version: '1.0.0', generation: 1 };
const TWO: PluginIdentity = { id: '@fixture/two', version: '1.0.0', generation: 1 };
const THREE: PluginIdentity = { id: '@fixture/three', version: '1.0.0', generation: 1 };
const WORKSPACE = { workspaceId: 'w1' } as unknown as WorkspaceContext;
const REQUEST = { workspace: WORKSPACE, sessionId: 's1', text: '一句话' };

type Contribute = (request: PluginSessionContextRequest) => unknown;

function registryWith(...entries: readonly [PluginIdentity, Contribute][]) {
  const registry = createPluginContributionRegistry();
  for (const [plugin, contribute] of entries) {
    registry.register(
      plugin,
      'session-context',
      'main',
      sessionContextContribution({
        contribute: (request) =>
          contribute(request) as ReturnType<
            Parameters<typeof sessionContextContribution>[0]['contribute']
          >,
      }),
    );
  }
  return registry;
}

function collect(
  registry: ReturnType<typeof createPluginContributionRegistry>,
  options: Parameters<typeof collectPluginSessionContext>[2] = {},
) {
  const dropped: PluginSessionContextDroppedNotice[] = [];
  return {
    dropped,
    result: collectPluginSessionContext(registry, REQUEST, {
      onDropped: (notice) => dropped.push(notice),
      ...options,
    }),
  };
}

describe('会话上下文贡献的收集', () => {
  it('按注册顺序收齐片段；不带即跳过；贡献者拿到会话、这一句与可中止信号', async () => {
    const seen: PluginSessionContextRequest[] = [];
    const registry = registryWith(
      [ONE, async () => ({ label: '一', text: '正文一' })],
      [TWO, () => undefined],
      [THREE, (request) => (seen.push(request), { label: '三', text: '正文三' })],
    );
    const { result, dropped } = collect(registry);
    expect(await result).toEqual([
      { label: '一', text: '正文一' },
      { label: '三', text: '正文三' },
    ]);
    expect(dropped).toEqual([]);
    expect(seen[0]).toMatchObject({ sessionId: 's1', text: '一句话', workspace: WORKSPACE });
    expect(seen[0]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('抛错、超限、形状不对：只丢那一份，各记一条只含身份与原因的诊断', async () => {
    const registry = registryWith(
      [
        ONE,
        () => {
          throw new Error('private');
        },
      ],
      [TWO, () => ({ label: '二', text: 'x'.repeat(65) })],
      [THREE, () => ({ text: '没有来源标签' })],
    );
    const { result, dropped } = collect(registry, { maxBytes: 64 });
    expect(await result).toEqual([]);
    // 并发收集：诊断按完成先后到达，不按注册顺序。
    expect([...dropped].sort((a, b) => a.pluginId.localeCompare(b.pluginId))).toEqual([
      { pluginId: ONE.id, version: '1.0.0', generation: 1, reason: 'error' },
      { pluginId: THREE.id, version: '1.0.0', generation: 1, reason: 'invalid' },
      { pluginId: TWO.id, version: '1.0.0', generation: 1, reason: 'oversize' },
    ]);
  });

  it('超时：不等它，记超时诊断并中止它的信号；别的贡献者照常带上', async () => {
    let aborted: AbortSignal | undefined;
    const registry = registryWith(
      [
        ONE,
        (request) => {
          aborted = request.signal;
          return new Promise(() => undefined);
        },
      ],
      [TWO, () => ({ label: '二', text: '正文二' })],
    );
    const { result, dropped } = collect(registry, { timeoutMs: 20 });
    expect(await result).toEqual([{ label: '二', text: '正文二' }]);
    expect(dropped).toEqual([
      { pluginId: ONE.id, version: '1.0.0', generation: 1, reason: 'timeout' },
    ]);
    expect(aborted?.aborted).toBe(true);
  });

  it('未启用的插件不被问', async () => {
    let asked = 0;
    const registry = registryWith([ONE, () => (asked++, { label: '一', text: '正文一' })]);
    const { result } = collect(registry, { enabledPluginIds: new Set([TWO.id]) });
    expect(await result).toEqual([]);
    expect(asked).toBe(0);
  });

  it('没有注册表即空', async () => {
    expect(await collectPluginSessionContext(undefined, REQUEST)).toEqual([]);
  });
});

describe('会话上下文贡献的声明对账', () => {
  const manifest: ToposPluginManifest = {
    id: ONE.id,
    version: '1.0.0',
    protocol: { major: 1, minor: 15 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: 'one',
      title: '示例',
      description: '验证声明对账。',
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
    },
  };
  const contribution = sessionContextContribution({ contribute: () => undefined });

  it('声明过的贡献进入注册表；未声明即整次激活拒收', async () => {
    const registry = createPluginContributionRegistry();
    const activation = await activatePlugin({
      manifest: {
        ...manifest,
        declares: { ...manifest.declares, sessionContexts: [{ id: 'main' }] },
      },
      generation: 1,
      contributionSink: registry,
      activate(registrar) {
        registrar.register('session-context', 'main', contribution);
      },
    });
    expect(activation.missingDeclarations).toEqual([]);
    expect(registry.list('session-context')).toHaveLength(1);
    await activation.revoke();

    await expect(
      activatePlugin({
        manifest,
        generation: 1,
        activate(registrar) {
          registrar.register('session-context', 'main', contribution);
        },
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_UNDECLARED' });
  });
});
