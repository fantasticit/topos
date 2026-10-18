import { parseToposPluginManifest } from '@topos/plugin-contract';
import { describe, expect, it } from 'vitest';

import { deferredToolGroupsOfSnapshot } from '@/index.js';

function manifest(id: string, deferred?: readonly Record<string, unknown>[]) {
  return parseToposPluginManifest(
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.10',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: id.replace(/\W/g, '-').replace(/^-+/, ''),
          title: `${id} 的标题`,
          description: '用于汇总用例。',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [{ id: 'example_a' }, { id: 'example_b' }],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
          internalTerms: [],
          ...(deferred === undefined ? {} : { deferred }),
        },
      },
    }),
  );
}

const alpha = manifest('@scope/alpha', [
  { id: 'alpha-one', summary: '甲一。', tools: ['example_a'], prompts: ['alpha-section'] },
  { id: 'alpha-two', title: '甲二', summary: '甲二。', tools: ['example_b'] },
]);
const beta = manifest('@scope/beta', [{ id: 'beta', summary: '乙。', tools: ['example_a'] }]);
const silent = manifest('@scope/silent');

function snapshotOf(manifests: ReturnType<typeof manifest>[]) {
  return {
    plugins: manifests.map((m) => ({ id: m.id, version: m.version, generation: 1 })),
    registry: { manifestOf: (plugin: { id: string }) => manifests.find((m) => m.id === plugin.id) },
  };
}

describe('deferredToolGroupsOfSnapshot', () => {
  it('按插件 id 码点序、再按声明序汇总；标题缺省取能力标题；所有者是插件 id', () => {
    const groups = deferredToolGroupsOfSnapshot(
      snapshotOf([beta, silent, alpha]),
      new Set([alpha.id, beta.id, silent.id]),
    );
    expect(groups).toEqual([
      {
        key: 'alpha-one',
        title: '@scope/alpha 的标题',
        summary: '甲一。',
        owner: '@scope/alpha',
        toolNames: ['example_a'],
        sectionIds: ['alpha-section'],
      },
      {
        key: 'alpha-two',
        title: '甲二',
        summary: '甲二。',
        owner: '@scope/alpha',
        toolNames: ['example_b'],
        sectionIds: [],
      },
      {
        key: 'beta',
        title: '@scope/beta 的标题',
        summary: '乙。',
        owner: '@scope/beta',
        toolNames: ['example_a'],
        sectionIds: [],
      },
    ]);
    expect(Object.isFrozen(groups)).toBe(true);
  });

  it('未启用的插件不出现', () => {
    const groups = deferredToolGroupsOfSnapshot(snapshotOf([alpha, beta]), new Set([beta.id]));
    expect(groups.map((group) => group.key)).toEqual(['beta']);
  });

  it('跨插件组名冲突即拒', () => {
    const clash = manifest('@scope/clash', [
      { id: 'beta', summary: '撞名。', tools: ['example_a'] },
    ]);
    expect(() =>
      deferredToolGroupsOfSnapshot(snapshotOf([beta, clash]), new Set([beta.id, clash.id])),
    ).toThrow(/DEFERRED_GROUP_KEY_CONFLICT/u);
  });
});
