import type { ToposPluginManifest } from '@topos/plugin-contract';
import { describe, expect, it } from 'vitest';

import { requiredPluginDependencyClosure, resolvePluginGraph } from '@/index.js';

function plugin(
  id: string,
  dependencies: ToposPluginManifest['capability']['dependencies'] = [],
  version = '1.0.0',
): ToposPluginManifest {
  return {
    id,
    version,
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: id,
      title: id,
      description: id,
      defaultEnabled: true,
      dependencies,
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
}

describe('插件依赖图', () => {
  it('双向可选调用关系可以激活，混合环只以必需依赖决定先后', () => {
    const left = plugin('@fixture/left', [{ id: '@fixture/right', range: '*', required: false }]);
    const right = plugin('@fixture/right', [{ id: '@fixture/left', range: '*', required: false }]);
    const optional = resolvePluginGraph([right, left]);
    expect(optional.blocked).toEqual([]);
    expect(optional.ordered.map((one) => one.id).sort()).toEqual([left.id, right.id]);
    const required = {
      ...left,
      capability: {
        ...left.capability,
        dependencies: [{ id: right.id, range: '*', required: true }],
      },
    };
    const mixed = resolvePluginGraph([required, right]);
    expect(mixed.blocked).toEqual([]);
    expect(mixed.ordered.map((one) => one.id)).toEqual([right.id, left.id]);
    expect(resolvePluginGraph([right, required])).toEqual(mixed);
  });
  it('从请求集合计算 required 依赖闭包，传递剔除且不把 optional 当硬依赖', () => {
    const base = plugin('@fixture/base');
    const middle = plugin('@fixture/middle', [{ id: base.id, range: '^1.0.0', required: true }]);
    const leaf = plugin('@fixture/leaf', [{ id: middle.id, range: '^1.0.0', required: true }]);
    const optional = plugin('@fixture/optional', [
      { id: base.id, range: '^1.0.0', required: false },
    ]);

    expect([
      ...requiredPluginDependencyClosure(
        [base, middle, leaf, optional],
        new Set([middle.id, leaf.id, optional.id]),
      ),
    ]).toEqual([optional.id]);
  });

  it('按依赖优先且同层按 id 排序，输入顺序不影响结果', () => {
    const base = plugin('@fixture/base');
    const dependent = plugin('@fixture/dependent', [
      { id: base.id, range: '^1.0.0', required: true },
    ]);
    const independent = plugin('@fixture/independent');

    expect(resolvePluginGraph([dependent, independent, base]).ordered.map((one) => one.id)).toEqual(
      ['@fixture/base', '@fixture/dependent', '@fixture/independent'],
    );
  });

  it('缺少 required 依赖时只阻止相关插件，可选依赖记为降级', () => {
    const required = plugin('@scope/required-consumer', [
      { id: '@scope/missing', range: '^1.0.0', required: true },
    ]);
    const optional = plugin('@scope/optional-consumer', [
      { id: '@scope/missing', range: '^1.0.0', required: false },
    ]);
    const independent = plugin('@scope/independent');

    const result = resolvePluginGraph([required, optional, independent]);

    expect(result.ordered.map((one) => one.id)).toEqual([
      '@scope/independent',
      '@scope/optional-consumer',
    ]);
    expect(result.blocked).toEqual([
      {
        pluginId: '@scope/required-consumer',
        code: 'PLUGIN_DEPENDENCY_MISSING',
        dependencyId: '@scope/missing',
      },
    ]);
    expect(result.degraded).toEqual([
      {
        pluginId: '@scope/optional-consumer',
        code: 'PLUGIN_OPTIONAL_DEPENDENCY_MISSING',
        dependencyId: '@scope/missing',
      },
    ]);
  });

  it('版本不满足与依赖环都 fail-closed', () => {
    const old = plugin('@scope/base', [], '1.0.0');
    const incompatible = plugin('@scope/new-consumer', [
      { id: old.id, range: '^2.0.0', required: true },
    ]);
    const left = plugin('@scope/left', [{ id: '@scope/right', range: '*', required: true }]);
    const right = plugin('@scope/right', [{ id: '@scope/left', range: '*', required: true }]);

    const result = resolvePluginGraph([right, incompatible, old, left]);

    expect(result.ordered.map((one) => one.id)).toEqual(['@scope/base']);
    expect(result.blocked).toEqual([
      {
        pluginId: '@scope/left',
        code: 'PLUGIN_DEPENDENCY_CYCLE',
        dependencyId: '@scope/right',
      },
      {
        pluginId: '@scope/new-consumer',
        code: 'PLUGIN_DEPENDENCY_VERSION',
        dependencyId: '@scope/base',
      },
      {
        pluginId: '@scope/right',
        code: 'PLUGIN_DEPENDENCY_CYCLE',
        dependencyId: '@scope/left',
      },
    ]);
  });

  it('required 依赖被阻止时沿反向依赖链传播，不影响独立插件', () => {
    const broken = plugin('@scope/broken', [{ id: '@scope/absent', range: '*', required: true }]);
    const consumer = plugin('@scope/consumer', [{ id: broken.id, range: '*', required: true }]);
    const independent = plugin('@scope/independent');

    const result = resolvePluginGraph([consumer, independent, broken]);

    expect(result.ordered.map((one) => one.id)).toEqual(['@scope/independent']);
    expect(result.blocked).toContainEqual({
      pluginId: '@scope/consumer',
      code: 'PLUGIN_DEPENDENCY_UNAVAILABLE',
      dependencyId: '@scope/broken',
    });
  });

  it('重复 id 的所有候选都被拒绝，不按发现顺序挑一个', () => {
    const first = plugin('@scope/duplicate', [], '1.0.0');
    const second = plugin('@scope/duplicate', [], '2.0.0');

    const result = resolvePluginGraph([first, second]);

    expect(result.ordered).toEqual([]);
    expect(result.blocked).toEqual([
      {
        pluginId: '@scope/duplicate',
        code: 'PLUGIN_DUPLICATE_ID',
        dependencyId: '@scope/duplicate',
      },
    ]);
  });
});
