/**
 * manifest `declares.readiness` 与就绪答复的解码（`topos-plugin-readiness-status`）。
 */
import { describe, expect, it } from 'vitest';

import {
  PLUGIN_READINESS_TEXT_LIMIT,
  PluginManifestError,
  parseToposPluginManifest,
  pluginReadinessOf,
} from '@/index.js';

const CONTROLS = ['example.status', 'example.other'];

function manifestWith(
  declares: Readonly<Record<string, unknown>>,
  controls: readonly string[] = CONTROLS,
): string {
  return JSON.stringify({
    name: '@scope/example-plugin',
    version: '1.2.3',
    toposPlugin: {
      protocol: '1.0',
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'example',
        title: '示例能力',
        description: '用于验证就绪状态登记。',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls,
        surfaces: [],
        appActions: [],
        events: [],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
        ...declares,
      },
    },
  });
}

describe('declares.readiness', () => {
  it('缺省即不自报；合法登记原样冻结', () => {
    expect(parseToposPluginManifest(manifestWith({})).declares.readiness).toBeUndefined();
    const parsed = parseToposPluginManifest(
      manifestWith({ readiness: { status: 'example.status' } }),
    );

    expect(parsed.declares.readiness).toEqual({ status: 'example.status' });
    expect(Object.isFrozen(parsed.declares.readiness)).toBe(true);
  });

  it('与仅限插件间调用的其它方法并存', () => {
    const parsed = parseToposPluginManifest(
      manifestWith({
        readiness: { status: 'example.status' },
        peerOnlyControls: ['example.other'],
      }),
    );

    expect(parsed.declares.readiness).toEqual({ status: 'example.status' });
    expect(parsed.declares.peerOnlyControls).toEqual(['example.other']);
  });

  it.each([
    ['方法不是本插件声明的 control', { readiness: { status: 'foreign.status' } }],
    [
      '方法被标成仅限插件间调用',
      { readiness: { status: 'example.status' }, peerOnlyControls: ['example.status'] },
    ],
    ['未知字段', { readiness: { status: 'example.status', list: 'example.other' } }],
    ['不是对象', { readiness: 'example.status' }],
  ])('%s 整份清单拒收', (_label, declares) => {
    expect(() => parseToposPluginManifest(manifestWith(declares))).toThrow(PluginManifestError);
  });
});

describe('就绪答复的解码', () => {
  it('可用 / 差一件事 两种形状原样认出，话两端空白去掉', () => {
    expect(pluginReadinessOf({ ready: true })).toEqual({ ready: true });
    expect(pluginReadinessOf({ ready: false, needsConfig: ' 尚未找到所需程序。 ' })).toEqual({
      ready: false,
      needsConfig: '尚未找到所需程序。',
    });
  });

  it('先去掉两端空白再量长度：恰好到上限的话带着空白也认得出', () => {
    const exact = '一'.repeat(PLUGIN_READINESS_TEXT_LIMIT);

    expect(pluginReadinessOf({ ready: false, needsConfig: `  ${exact}\n` })).toEqual({
      ready: false,
      needsConfig: exact,
    });
  });

  it.each([
    ['不是对象', 'ready'],
    ['缺 ready', { needsConfig: '差一件事。' }],
    ['不可用却没有话', { ready: false }],
    ['话是空的', { ready: false, needsConfig: '  ' }],
    ['话过长', { ready: false, needsConfig: '一'.repeat(PLUGIN_READINESS_TEXT_LIMIT + 1) }],
  ])('%s → 认不出', (_label, value) => {
    expect(pluginReadinessOf(value)).toBeUndefined();
  });
});
