/**
 * manifest `declares.fileSources`：插件登记通用文件来源（U15，design §23.19）。
 */
import { describe, expect, it } from 'vitest';

import { PluginManifestError, parseToposPluginManifest } from '@/index.js';

const CONTROLS = ['files.list', 'files.read', 'files.thumbnail', 'files.explain', 'files.reveal'];

function manifestWith(
  fileSources: unknown,
  controls: readonly string[] = CONTROLS,
  surfaces: readonly unknown[] = [],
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
        description: '用于验证文件来源登记。',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls,
        surfaces,
        appActions: [],
        events: [],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
        ...(fileSources === undefined ? {} : { fileSources }),
      },
    },
  });
}

const SOURCE = { id: 'files', title: '示例文件', list: 'files.list', read: 'files.read' };
const OPTIONAL = { thumbnail: 'files.thumbnail', explain: 'files.explain', reveal: 'files.reveal' };

describe('declares.fileSources', () => {
  it('缺省即没有来源；合法登记原样冻结，缩略图方法可缺省', () => {
    expect(parseToposPluginManifest(manifestWith(undefined)).declares.fileSources).toBeUndefined();
    const parsed = parseToposPluginManifest(
      manifestWith([SOURCE, { ...SOURCE, id: 'images', ...OPTIONAL }]),
    );

    expect(parsed.declares.fileSources).toEqual([SOURCE, { ...SOURCE, id: 'images', ...OPTIONAL }]);
    expect(Object.isFrozen(parsed.declares.fileSources?.[0])).toBe(true);
  });

  it('只有显式声明支持原件的来源才保留原件下载能力', () => {
    const parsed = parseToposPluginManifest(manifestWith([{ ...SOURCE, originalDownload: true }]));
    expect(parsed.declares.fileSources?.[0]?.originalDownload).toBe(true);
    expect(() =>
      parseToposPluginManifest(manifestWith([{ ...SOURCE, originalDownload: 'yes' }])),
    ).toThrow(PluginManifestError);
  });

  it.each([
    ['不是数组', { ...SOURCE }],
    ['未知字段', [{ ...SOURCE, url: 'x' }]],
    ['键文法', [{ ...SOURCE, id: 'Files' }]],
    ['空标题', [{ ...SOURCE, title: ' ' }]],
    ['标题过长', [{ ...SOURCE, title: '一'.repeat(25) }]],
    ['缺 list', [{ id: 'files', title: '示例文件', read: 'files.read' }]],
    ['缺 read', [{ id: 'files', title: '示例文件', list: 'files.list' }]],
    ['重复键', [SOURCE, SOURCE]],
  ])('%s整份拒收', (_label, fileSources) => {
    expect(() => parseToposPluginManifest(manifestWith(fileSources))).toThrow(PluginManifestError);
  });

  it.each([
    ['list', { ...SOURCE, list: 'files.other' }],
    ['read', { ...SOURCE, read: 'files.other' }],
    ['thumbnail', { ...SOURCE, thumbnail: 'files.other' }],
    ['explain', { ...SOURCE, explain: 'files.other' }],
    ['reveal', { ...SOURCE, reveal: 'files.other' }],
  ])('%s 指向本插件未声明的 control 即拒收', (_field, source) => {
    expect(() => parseToposPluginManifest(manifestWith([source]))).toThrow(PluginManifestError);
  });
});

const ROUTE = {
  id: 'files-page',
  title: '示例页',
  icon: 'folder',
  slot: 'route',
  layout: 'page',
  entry: 'dist/surface/index.html',
  lifecycle: 'runtime',
};

describe('declares.fileSources[].surface', () => {
  it('指向本插件声明的 route 槽界面即收下', () => {
    const parsed = parseToposPluginManifest(
      manifestWith([{ ...SOURCE, surface: 'files-page' }], CONTROLS, [ROUTE]),
    );
    expect(parsed.declares.fileSources?.[0]?.surface).toBe('files-page');
  });

  it.each([
    ['未声明的界面', [ROUTE], 'other-page'],
    [
      '非 route 槽的界面',
      [{ ...ROUTE, slot: 'settings', settingsPlacement: 'plugin' }],
      'files-page',
    ],
  ])('%s整份拒收', (_label, surfaces, surface) => {
    expect(() =>
      parseToposPluginManifest(manifestWith([{ ...SOURCE, surface }], CONTROLS, surfaces)),
    ).toThrow(PluginManifestError);
  });
});
