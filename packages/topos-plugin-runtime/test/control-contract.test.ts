/**
 * 注册期 control 契约门：不带平台契约标记的 control 在激活时即失败并回滚，
 * 而不是注册成功、到调用时才「不可用」。
 */
import type { ToposPluginManifest } from '@topos/plugin-contract';
import { controlContribution } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  activatePlugin,
  createPluginContributionRegistry,
  isPlatformControlContribution,
} from '@/index.js';

const manifest: ToposPluginManifest = {
  id: '@scope/control-plugin',
  version: '1.0.0',
  protocol: { major: 1, minor: 0 },
  runtime: { entry: 'dist/plugin.js' },
  capability: {
    key: 'control-example',
    title: '示例插件',
    description: '验证 control 契约门。',
    defaultEnabled: true,
    dependencies: [],
    requires: [],
    modelSlots: [],
  },
  declares: {
    tools: [],
    prompts: [],
    controls: ['example.read'],
    surfaces: [],
    appActions: [],
    events: [],
    interceptors: [],
    backgroundServices: [],
    providedSlots: [],
    consumedSlots: [],
  },
};

const handle = async () => ({ ok: true });

async function activateWith(value: unknown) {
  const registry = createPluginContributionRegistry();
  const earlier = vi.fn();
  const failure = activatePlugin({
    manifest: { ...manifest, declares: { ...manifest.declares, events: [{ id: 'x.event' }] } },
    generation: 1,
    contributionSink: registry,
    activate(registrar) {
      registrar.register('event', 'x.event', { replayEntry: () => undefined }, earlier);
      registrar.register('control', 'example.read', value);
    },
  });
  return { registry, earlier, failure };
}

describe('注册期 control 契约门', () => {
  it('平台契约形状照常注册', async () => {
    const { registry, failure } = await activateWith(controlContribution(['example.read'], handle));
    await failure;
    expect(registry.list('control').map((record) => record.id)).toEqual(['example.read']);
  });

  it.each([
    ['只带 methods + handle 的旧式形状', { methods: ['example.read'], handle }],
    ['契约标记不对', { api: 'topos.platform-control.v0', methods: ['example.read'], handle }],
    [
      '不认识的 dataScope',
      { api: 'topos.platform-control.v1', methods: ['example.read'], handle, dataScope: 'host' },
    ],
    ['methods 未含所注册方法', controlContribution(['example.other'], handle)],
  ])('%s：激活即失败、已登记的贡献回滚、注册表里不留 control', async (_name, value) => {
    const { registry, earlier, failure } = await activateWith(value);
    await expect(failure).rejects.toMatchObject({ code: 'PLUGIN_CONTRIBUTION_INVALID' });
    expect(earlier).toHaveBeenCalledOnce();
    expect(registry.list('control')).toEqual([]);
  });

  it('判据与 controlContribution 的产出一致', () => {
    expect(isPlatformControlContribution(controlContribution(['a'], handle))).toBe(true);
    expect(
      isPlatformControlContribution(controlContribution(['a'], handle, { dataScope: 'user' })),
    ).toBe(true);
    expect(isPlatformControlContribution({ methods: ['a'], handle })).toBe(false);
    expect(isPlatformControlContribution(null)).toBe(false);
  });
});
