/**
 * manifest `declares.mentionSources`：插件经通用 `@` 候选提供者贡献 Agent 提及候选（design §23.22）。
 */
import { describe, expect, it } from 'vitest';

import { PluginManifestError, parseToposPluginManifest } from '@/index.js';

const CONTROLS = ['candidates.list', 'other.list'];

function manifestWith(mentionSources: unknown, controls: readonly string[] = CONTROLS): string {
  return JSON.stringify({
    name: '@scope/example-plugin',
    version: '1.2.3',
    toposPlugin: {
      protocol: '1.0',
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'example',
        title: '示例能力',
        description: '用于验证 @ 候选登记。',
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
        ...(mentionSources === undefined ? {} : { mentionSources }),
      },
    },
  });
}

const SOURCE = { id: 'people', title: '当前可点名的 Agent', list: 'candidates.list' };

describe('declares.mentionSources', () => {
  it('斜杠来源必须声明合法引用种类，且不能设置 @ 专用字段', () => {
    const slash = {
      id: 'guides',
      title: '指引',
      list: 'candidates.list',
      trigger: 'slash',
      mentionKind: 'guide',
    };
    expect(parseToposPluginManifest(manifestWith([slash])).declares.mentionSources).toEqual([
      slash,
    ]);
    expect(() =>
      parseToposPluginManifest(manifestWith([{ ...slash, mentionKind: 'Bad' }])),
    ).toThrow(PluginManifestError);
    expect(() => parseToposPluginManifest(manifestWith([{ ...slash, hint: '对象' }]))).toThrow(
      PluginManifestError,
    );
  });
  it('斜杠来源可声明置前与本插件图像读取方法', () => {
    const source = {
      id: 'items',
      title: '候选',
      list: 'candidates.list',
      trigger: 'slash',
      mentionKind: 'item',
      placement: 'leading',
      imageRead: 'other.list',
    };
    expect(parseToposPluginManifest(manifestWith([source])).declares.mentionSources).toEqual([
      source,
    ]);
    expect(() =>
      parseToposPluginManifest(manifestWith([{ ...source, imageRead: 'foreign.read' }])),
    ).toThrow(PluginManifestError);
  });
  it('缺省即没有来源；合法登记原样冻结，占位提示可缺省', () => {
    expect(
      parseToposPluginManifest(manifestWith(undefined)).declares.mentionSources,
    ).toBeUndefined();
    const parsed = parseToposPluginManifest(
      manifestWith([SOURCE, { ...SOURCE, id: 'more', hint: '可点名对象' }]),
    );

    expect(parsed.declares.mentionSources).toEqual([
      SOURCE,
      { ...SOURCE, id: 'more', hint: '可点名对象' },
    ]);
    expect(Object.isFrozen(parsed.declares.mentionSources?.[0])).toBe(true);
  });

  it.each([
    ['列举方法不是本插件声明的 control', [{ ...SOURCE, list: 'foreign.list' }]],
    ['标识不合文法', [{ ...SOURCE, id: 'People' }]],
    ['标题为空', [{ ...SOURCE, title: ' ' }]],
    ['标题超过 24 字', [{ ...SOURCE, title: '一'.repeat(25) }]],
    ['提示超过 12 字', [{ ...SOURCE, hint: '一'.repeat(13) }]],
    ['提示为空', [{ ...SOURCE, hint: '' }]],
    ['未知字段', [{ ...SOURCE, read: 'candidates.list' }]],
    // 收件人型 @ 已随 @ 派发入口删除（meyli-session-engines D01）：不再是可登记的字段。
    ['收件人型落点', [{ ...SOURCE, insert: 'recipient' }]],
    ['标识重复', [SOURCE, SOURCE]],
    ['不是数组', SOURCE],
  ])('%s 整份清单拒收', (_label, mentionSources) => {
    expect(() => parseToposPluginManifest(manifestWith(mentionSources))).toThrow(
      PluginManifestError,
    );
  });
});
