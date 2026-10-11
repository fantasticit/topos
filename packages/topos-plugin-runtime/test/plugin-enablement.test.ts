import type { ToposPluginManifest } from '@topos/plugin-contract';
import { describe, expect, it } from 'vitest';

import { environmentSwitchOf, resolvePluginEnablement } from '@/index.js';

function plugin(
  id: string,
  capability: Partial<ToposPluginManifest['capability']> = {},
): ToposPluginManifest {
  return {
    id,
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: id.replace('@fixture/', ''),
      title: id,
      description: id,
      defaultEnabled: true,
      dependencies: [],
      requires: [],
      modelSlots: [],
      ...capability,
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

const BASE = plugin('@fixture/base', { environmentKey: 'FIXTURE_BASE' });
const DEPENDENT = plugin('@fixture/dependent', {
  requires: [BASE.id],
  dependencies: [{ id: BASE.id, range: '^1.0.0', required: true }],
});
const PINNED = plugin('@fixture/pinned', {
  pinnedReason: '平台测试需要固定启用。',
  environmentKey: 'FIXTURE_PINNED',
});
const OPT_IN = plugin('@fixture/opt-in', { defaultEnabled: false });

function stateOf(result: ReturnType<typeof resolvePluginEnablement>, id: string) {
  const state = result.states.find((one) => one.pluginId === id);
  if (state === undefined) {
    throw new Error(`缺少 ${id}`);
  }
  return state;
}

describe('插件启用判据', () => {
  it('零插件时三个结论都为空', () => {
    const result = resolvePluginEnablement({ manifests: [], environment: {} });
    expect(result.states).toEqual([]);
    expect([...result.requested]).toEqual([]);
    expect([...result.runnable]).toEqual([]);
  });

  it('依赖优先排序，同层按能力键，输入顺序不影响结果', () => {
    const result = resolvePluginEnablement({
      manifests: [DEPENDENT, PINNED, OPT_IN, BASE],
      environment: {},
    });
    expect(result.states.map((one) => one.key)).toEqual(['base', 'opt-in', 'pinned', 'dependent']);
  });

  it('无偏好时按清单缺省；显式偏好压过缺省', () => {
    const defaults = resolvePluginEnablement({ manifests: [OPT_IN, BASE], environment: {} });
    expect(stateOf(defaults, OPT_IN.id).enabled).toBe(false);
    expect(stateOf(defaults, BASE.id).enabled).toBe(true);
    const chosen = resolvePluginEnablement({
      manifests: [OPT_IN, BASE],
      environment: {},
      preferences: new Map([
        ['opt-in', true],
        ['base', false],
      ]),
    });
    expect(stateOf(chosen, OPT_IN.id).enabled).toBe(true);
    expect(stateOf(chosen, BASE.id).enabled).toBe(false);
  });

  it('依赖关掉时被带着关，并说出被谁带着关；自己关着时不报依赖', () => {
    const result = resolvePluginEnablement({
      manifests: [BASE, DEPENDENT],
      environment: {},
      preferences: new Map([['base', false]]),
    });
    expect(stateOf(result, DEPENDENT.id)).toMatchObject({
      enabled: false,
      selfEnabled: true,
      blockedBy: BASE.id,
    });
    const both = resolvePluginEnablement({
      manifests: [BASE, DEPENDENT],
      environment: {},
      preferences: new Map([
        ['base', false],
        ['dependent', false],
      ]),
    });
    expect(stateOf(both, DEPENDENT.id).blockedBy).toBeUndefined();
  });

  it('运行期依赖不在目录或成环时不开（失败即关）', () => {
    const orphan = plugin('@fixture/orphan', { requires: ['@fixture/absent'] });
    const left = plugin('@fixture/left', { requires: ['@fixture/right'] });
    const right = plugin('@fixture/right', { requires: ['@fixture/left'] });
    const result = resolvePluginEnablement({ manifests: [orphan, left, right], environment: {} });
    expect(stateOf(result, orphan.id)).toMatchObject({
      enabled: false,
      blockedBy: '@fixture/absent',
    });
    expect(stateOf(result, left.id).enabled).toBe(false);
    expect(stateOf(result, right.id).enabled).toBe(false);
    // 缺失的依赖不挡排序（照常按层就位）；成环的那几个排在最后。
    expect(result.states.map((one) => one.key)).toEqual(['orphan', 'left', 'right']);
  });

  it('钉死的不可被偏好关掉', () => {
    const pinned = resolvePluginEnablement({
      manifests: [PINNED],
      environment: {},
      preferences: new Map([['pinned', false]]),
    });
    expect(stateOf(pinned, PINNED.id)).toMatchObject({
      enabled: true,
      pinned: '平台测试需要固定启用。',
    });
    expect(stateOf(pinned, PINNED.id).lockedBy).toBeUndefined();
  });

  /** 用户裁决 2026-10-11：钉死项永远开启，环境变量只开关非钉死项。 */
  it('钉死项被环境变量要求关闭时仍开启，且不报环境变量锁定', () => {
    const result = resolvePluginEnablement({
      manifests: [PINNED],
      environment: { FIXTURE_PINNED: 'off' },
    });
    expect(stateOf(result, PINNED.id)).toMatchObject({ enabled: true, selfEnabled: true });
    expect(stateOf(result, PINNED.id).lockedBy).toBeUndefined();
  });

  it('非钉死项照常受环境变量控制，并压过用户偏好', () => {
    const on = resolvePluginEnablement({
      manifests: [BASE],
      environment: { FIXTURE_BASE: '1' },
      preferences: new Map([['base', false]]),
    });
    expect(stateOf(on, BASE.id)).toMatchObject({ enabled: true, lockedBy: 'FIXTURE_BASE' });
    const off = resolvePluginEnablement({
      manifests: [BASE],
      environment: { FIXTURE_BASE: 'off' },
      preferences: new Map([['base', true]]),
    });
    expect(stateOf(off, BASE.id)).toMatchObject({ enabled: false, lockedBy: 'FIXTURE_BASE' });
  });

  it('必需依赖（dependencies）与运行期依赖同一个依据：关掉即带着关，states 与 requested 一致', () => {
    const consumer = plugin('@fixture/consumer', {
      dependencies: [{ id: BASE.id, range: '^1.0.0', required: true }],
    });
    const result = resolvePluginEnablement({
      manifests: [BASE, consumer],
      environment: {},
      preferences: new Map([['base', false]]),
    });
    expect(stateOf(result, consumer.id)).toMatchObject({ enabled: false, blockedBy: BASE.id });
    for (const state of result.states) {
      expect(result.requested.has(state.pluginId)).toBe(state.enabled);
    }
  });

  /** 主会话裁定（依据用户「钉死项永远开启」）：钉死项的必需依赖（含传递）同等强制开启。 */
  describe('钉死项的必需依赖', () => {
    const middle = plugin('@fixture/middle', { requires: [BASE.id] });
    const pinnedTop = plugin('@fixture/pinned-top', {
      pinnedReason: '平台测试需要固定启用。',
      dependencies: [{ id: middle.id, range: '^1.0.0', required: true }],
    });
    const optionalUser = plugin('@fixture/optional-user', {
      pinnedReason: '平台测试需要固定启用。',
      dependencies: [{ id: OPT_IN.id, range: '^1.0.0', required: false }],
    });
    const manifests = [BASE, middle, pinnedTop, OPT_IN, optionalUser];

    it('环境变量与旧偏好都关不掉，且说出被谁钉住、不报环境变量锁定', () => {
      const result = resolvePluginEnablement({
        manifests,
        environment: { FIXTURE_BASE: '0' },
        preferences: new Map([
          ['base', false],
          ['middle', false],
        ]),
      });
      for (const id of [BASE.id, middle.id, pinnedTop.id]) {
        expect(stateOf(result, id).enabled).toBe(true);
        expect(result.requested.has(id)).toBe(true);
      }
      expect(stateOf(result, BASE.id)).toMatchObject({ requiredBy: [pinnedTop.id] });
      expect(stateOf(result, BASE.id).lockedBy).toBeUndefined();
      expect(stateOf(result, middle.id).requiredBy).toEqual([pinnedTop.id]);
    });

    it('可选依赖不被钉住；钉死项自身不带 requiredBy', () => {
      const result = resolvePluginEnablement({ manifests, environment: {} });
      expect(stateOf(result, OPT_IN.id).requiredBy).toBeUndefined();
      expect(stateOf(result, OPT_IN.id).enabled).toBe(false);
      expect(stateOf(result, pinnedTop.id).requiredBy).toBeUndefined();
    });
  });

  it('requested 是开着且必需依赖闭合的集合；runnable 再限定为已加载', () => {
    const result = resolvePluginEnablement({
      manifests: [BASE, DEPENDENT, OPT_IN],
      environment: {},
      loaded: new Set([DEPENDENT.id]),
    });
    expect([...result.requested].sort()).toEqual([BASE.id, DEPENDENT.id]);
    // 地基没加载成功，依赖它的那个也不进运行。
    expect([...result.runnable]).toEqual([]);
    const loaded = resolvePluginEnablement({
      manifests: [BASE, DEPENDENT],
      environment: {},
      loaded: new Set([BASE.id, DEPENDENT.id]),
    });
    expect([...loaded.runnable].sort()).toEqual([BASE.id, DEPENDENT.id]);
  });

  it('必需依赖（dependencies）未开时从 requested 剔除，即使运行期依赖未声明', () => {
    const loose = plugin('@fixture/loose', {
      dependencies: [{ id: BASE.id, range: '^1.0.0', required: true }],
    });
    const result = resolvePluginEnablement({
      manifests: [BASE, loose],
      environment: { FIXTURE_BASE: '0' },
    });
    // 必需依赖与运行期依赖同一个依据（D1 增量审查）：判为关并说出被谁带着关，与 requested 一致。
    expect(stateOf(result, loose.id)).toMatchObject({ enabled: false, blockedBy: BASE.id });
    expect(result.requested.has(loose.id)).toBe(false);
  });

  it('环境变量开关：未设置为未定，0/false/off/空串为关，其余为开', () => {
    expect(environmentSwitchOf(undefined)).toBeUndefined();
    for (const off of ['0', 'false', ' OFF ', '']) {
      expect(environmentSwitchOf(off)).toBe(false);
    }
    for (const on of ['1', 'true', 'yes']) {
      expect(environmentSwitchOf(on)).toBe(true);
    }
  });
});
