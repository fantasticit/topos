import { afterAll, describe, expect, it } from 'vitest';
import { createKernelPluginRegistry } from '@topos/core';

import {
  capabilityBlocksOf,
  capabilityEnabledSet,
  capabilityStatesOf,
  type CapabilityState,
} from '@/host-capabilities.js';

// 宿主测试只约束通用消费机制；包名、能力数与依赖图属于贡献者。
const registrar = createKernelPluginRegistry();
const probe = registrar.forPlugin('@probe/independent', undefined, { provenance: 'builtin' });
probe.addCapability({ id: 'leaf', requires: ['middle'] });
probe.addCapability({ id: 'middle', requires: ['base'] });
probe.addCapability({ id: 'base', requires: [], envKey: 'PROBE_BASE' });
probe.addCapability({ id: 'fixed', requires: [], pinned: '固定能力' });
probe.addCapability({
  id: 'independent',
  requires: [],
  environment: [{ key: 'PROBE_NAME', description: '实例名称' }],
});
afterAll(() => registrar.dispose());

function stateOf(states: readonly CapabilityState[], id: string): CapabilityState {
  const found = states.find((one) => one.id === id);
  if (found === undefined) {
    throw new Error(`能力块 ${id} 不在解析结果里`);
  }
  return found;
}

function resolve(
  disabled: readonly string[] = [],
  env: Readonly<Record<string, string | undefined>> = {},
): readonly CapabilityState[] {
  return capabilityStatesOf({ env, disabled: new Set(disabled), plugins: registrar.capabilities });
}

describe('能力块的开放集合', () => {
  it('归属来自注册者而不是包名前缀，所有贡献完整透传', () => {
    const blocks = capabilityBlocksOf(registrar.capabilities);
    expect(blocks).toHaveLength(registrar.capabilities.length);
    for (const owned of registrar.capabilities) {
      expect(blocks.find((one) => one.id === owned.contribution.id)).toEqual({
        ...owned.contribution,
        packageName: owned.pluginId,
      });
    }
  });

  it('逆序声明的多层依赖按拓扑序交给开关解析', () => {
    const ids = capabilityBlocksOf(registrar.capabilities).map((one) => one.id);
    expect(ids.indexOf('base')).toBeLessThan(ids.indexOf('middle'));
    expect(ids.indexOf('middle')).toBeLessThan(ids.indexOf('leaf'));
  });

  it('空目录、新增独立插件、撤销插件均不需要修改宿主名单', () => {
    const dynamic = createKernelPluginRegistry();
    expect(capabilityBlocksOf(dynamic.capabilities)).toEqual([]);
    dynamic.forPlugin('vendor:extra').addCapability({ id: 'extra', requires: [] });
    expect(capabilityBlocksOf(dynamic.capabilities)).toEqual([
      { id: 'extra', requires: [], packageName: 'vendor:extra' },
    ]);
    dynamic.disposePlugin('vendor:extra');
    expect(capabilityBlocksOf(dynamic.capabilities)).toEqual([]);
    dynamic.dispose();
  });
});

describe('能力块开关优先级与依赖', () => {
  it('默认开启全部声明的能力', () => {
    expect(
      [
        ...capabilityEnabledSet({ env: {}, disabled: new Set(), plugins: registrar.capabilities }),
      ].sort(),
    ).toEqual(registrar.capabilities.map((one) => one.contribution.id).sort());
  });

  it('关闭依赖后多层级联，不影响独立能力，恢复后重新启用', () => {
    const states = resolve(['base']);
    expect(stateOf(states, 'base').enabled).toBe(false);
    expect(stateOf(states, 'middle')).toMatchObject({
      enabled: false,
      selfEnabled: true,
      blockedBy: 'base',
    });
    expect(stateOf(states, 'leaf')).toMatchObject({
      enabled: false,
      selfEnabled: true,
      blockedBy: 'middle',
    });
    expect(stateOf(states, 'independent').enabled).toBe(true);
    expect(stateOf(resolve(), 'leaf').enabled).toBe(true);
    expect(stateOf(resolve(['base', 'leaf']), 'leaf').selfEnabled).toBe(false);
  });

  it.each(['0', 'false', 'off', ''])('显式环境关闭 %j 优先于默认值并锁定', (value) => {
    expect(stateOf(resolve([], { PROBE_BASE: value }), 'base')).toMatchObject({
      enabled: false,
      lockedBy: 'PROBE_BASE',
    });
  });

  it('环境开启优先于用户停用，未设置环境键不锁定', () => {
    expect(stateOf(resolve(['base'], { PROBE_BASE: '1' }), 'base')).toMatchObject({
      enabled: true,
      lockedBy: 'PROBE_BASE',
    });
    expect(stateOf(resolve(), 'base').lockedBy).toBeUndefined();
  });

  it('固定能力优先于用户停用', () => {
    expect(stateOf(resolve(['fixed']), 'fixed')).toMatchObject({
      enabled: true,
      pinned: expect.any(String),
    });
  });

  it('参数型环境声明不是开关，不得锁住能力', () => {
    expect(
      stateOf(resolve(['independent'], { PROBE_NAME: 'instance' }), 'independent'),
    ).toMatchObject({ enabled: false });
    expect(
      stateOf(resolve([], { PROBE_NAME: 'instance' }), 'independent').lockedBy,
    ).toBeUndefined();
  });

  it('独立能力可单独停用，不连带其他能力', () => {
    const states = resolve(['independent']);
    expect(stateOf(states, 'independent').enabled).toBe(false);
    expect(stateOf(states, 'leaf').enabled).toBe(true);
  });
});
