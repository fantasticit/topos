/**
 * manifest `declares.metrics`：插件登记自己的计量与排行卡标题（G5）。
 */
import { describe, expect, it } from 'vitest';

import { PluginManifestError, parseToposPluginManifest } from '@/index.js';

function manifestWith(metrics: unknown): string {
  return JSON.stringify({
    name: '@scope/example-plugin',
    version: '1.2.3',
    toposPlugin: {
      protocol: '1.0',
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'example',
        title: '示例能力',
        description: '用于验证计量登记。',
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
        ...(metrics === undefined ? {} : { metrics }),
      },
    },
  });
}

describe('计量登记', () => {
  it('解析出键与标题，顺序照登记', () => {
    const parsed = parseToposPluginManifest(
      manifestWith([
        { key: 'runs', title: '运行' },
        { key: 'fixture-dispatch', title: '派遣' },
      ]),
    );

    expect(parsed.declares.metrics).toEqual([
      { key: 'runs', title: '运行' },
      { key: 'fixture-dispatch', title: '派遣' },
    ]);
  });

  it('不登记即没有这个字段', () => {
    expect(parseToposPluginManifest(manifestWith(undefined)).declares.metrics).toBeUndefined();
  });

  it.each([
    ['大写键', [{ key: 'Runs', title: '运行' }]],
    ['数字开头的键', [{ key: '1runs', title: '运行' }]],
    ['空标题', [{ key: 'runs', title: ' ' }]],
    ['超长标题', [{ key: 'runs', title: '长'.repeat(25) }]],
    [
      '重复键',
      [
        { key: 'runs', title: '甲' },
        { key: 'runs', title: '乙' },
      ],
    ],
    ['未知字段', [{ key: 'runs', title: '运行', unit: '次' }]],
    ['不是数组', { key: 'runs', title: '运行' }],
  ])('%s 整份拒收', (_label, value) => {
    expect(() => parseToposPluginManifest(manifestWith(value))).toThrow(PluginManifestError);
  });
});
