import { describe, expect, it } from 'vitest';

import {
  capabilityBlocksFromManifests,
  capabilityEnabled,
  capabilityEnabledSet,
  capabilityStatesOf,
  type CapabilityState,
} from '@/host-capabilities.js';

import { syntheticPluginManifest } from './synthetic-plugin.js';

const BLOCKS = capabilityBlocksFromManifests([
  syntheticPluginManifest({ id: '@fixture/base', key: 'base' }),
  syntheticPluginManifest({
    id: '@fixture/dependent',
    key: 'dependent',
    requires: ['@fixture/base'],
    environmentKey: 'TOPOS_FIXTURE_DEPENDENT',
  }),
  syntheticPluginManifest({
    id: '@fixture/pinned',
    key: 'pinned',
    pinnedReason: '平台测试需要验证固定启用。',
  }),
  syntheticPluginManifest({ id: '@fixture/independent', key: 'independent' }),
]);

function stateOf(states: readonly CapabilityState[], id: string): CapabilityState {
  const found = states.find((one) => one.id === id);
  if (found === undefined) {
    throw new Error(`合成能力 ${id} 不在解析结果里`);
  }
  return found;
}

function resolve(
  disabled: readonly string[] = [],
  env: Readonly<Record<string, string | undefined>> = {},
): readonly CapabilityState[] {
  return capabilityStatesOf({ blocks: BLOCKS, env, disabled: new Set(disabled) });
}

describe('能力清单投影', () => {
  it('拒绝重复身份、缺失依赖与非法模型槽', () => {
    const base = syntheticPluginManifest({ id: '@fixture/invalid', key: 'invalid' });
    expect(() => capabilityBlocksFromManifests([base, base])).toThrow('重复');

    const missing = {
      ...base,
      capability: { ...base.capability, requires: ['@fixture/missing'] },
    };
    expect(() => capabilityBlocksFromManifests([missing])).toThrow('不在能力目录');

    for (const slot of [null, {}, { requirements: {} }, { requirements: { anyOf: [] } }]) {
      const invalidSlot = {
        ...base,
        capability: { ...base.capability, modelSlots: [slot] },
      };
      expect(() => capabilityBlocksFromManifests([invalidSlot as typeof base])).toThrow();
    }
  });

  it('拒绝循环依赖，并校验模型槽文本字段', () => {
    const left = syntheticPluginManifest({ id: '@fixture/left', key: 'left' });
    const right = syntheticPluginManifest({ id: '@fixture/right', key: 'right' });
    const cyclicLeft = {
      ...left,
      capability: { ...left.capability, requires: ['@fixture/right'] },
    };
    const cyclicRight = {
      ...right,
      capability: { ...right.capability, requires: ['@fixture/left'] },
    };
    expect(() => capabilityBlocksFromManifests([cyclicLeft, cyclicRight])).toThrow('存在环');

    const invalidText = {
      ...left,
      capability: {
        ...left.capability,
        modelSlots: [{ key: '', title: '模型', requirements: { anyOf: [{}] } }],
      },
    };
    expect(() => capabilityBlocksFromManifests([invalidText as typeof left])).toThrow('非空字符串');
  });
  it('身份与包归属全部来自 manifest', () => {
    expect(BLOCKS.map((one) => one.id)).toEqual(['base', 'independent', 'pinned', 'dependent']);
    expect(BLOCKS.map((one) => one.packageName)).toEqual([
      '@fixture/base',
      '@fixture/independent',
      '@fixture/pinned',
      '@fixture/dependent',
    ]);
  });

  it('声明顺序可表达依赖拓扑', () => {
    const seen = new Set<string>();
    for (const block of BLOCKS) {
      for (const required of block.requires) {
        expect(seen.has(required)).toBe(true);
      }
      seen.add(block.id);
    }
  });

  it('环境键由 manifest 提供并保持唯一', () => {
    const declared = BLOCKS.flatMap((one) => (one.envKey === undefined ? [] : [one.envKey]));

    expect(declared).toEqual(['TOPOS_FIXTURE_DEPENDENT']);
    expect(new Set(declared).size).toBe(declared.length);
  });
});

describe('能力启停解析', () => {
  it('环境变量未声明时缺省启用', () => {
    expect(capabilityEnabled({}, 'TOPOS_FIXTURE')).toBe(true);
  });
  it('缺省启用全部插件', () => {
    expect([...capabilityEnabledSet({ blocks: BLOCKS, env: {}, disabled: new Set() })]).toEqual([
      'base',
      'independent',
      'pinned',
      'dependent',
    ]);
  });

  it('停用地基会级联阻断依赖者，但不影响无关插件', () => {
    const states = resolve(['base']);

    expect(stateOf(states, 'base').enabled).toBe(false);
    expect(stateOf(states, 'dependent').enabled).toBe(false);
    expect(stateOf(states, 'dependent').blockedBy).toBe('base');
    expect(stateOf(states, 'independent').enabled).toBe(true);
  });

  it('依赖者自身偏好与级联结果分开记录', () => {
    expect(stateOf(resolve(['base']), 'dependent').selfEnabled).toBe(true);
    expect(stateOf(resolve(['base', 'dependent']), 'dependent').selfEnabled).toBe(false);
  });

  it('部署环境显式取值优先于用户偏好并标记锁定来源', () => {
    const off = stateOf(resolve([], { TOPOS_FIXTURE_DEPENDENT: '0' }), 'dependent');
    const on = stateOf(resolve(['dependent'], { TOPOS_FIXTURE_DEPENDENT: '1' }), 'dependent');

    expect(off.enabled).toBe(false);
    expect(off.lockedBy).toBe('TOPOS_FIXTURE_DEPENDENT');
    expect(on.enabled).toBe(true);
    expect(on.lockedBy).toBe('TOPOS_FIXTURE_DEPENDENT');
  });

  it('固定启用插件忽略停用偏好并给出原因', () => {
    const state = stateOf(resolve(['pinned']), 'pinned');

    expect(state.enabled).toBe(true);
    expect(state.pinned).toBe('平台测试需要验证固定启用。');
  });
});
