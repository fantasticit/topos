/**
 * manifest `declares.peerOnlyControls`：只供其它插件经 `peers.call` 调用的 control。
 * 平台据此拒绝界面与宿主外部经 `plugin.call` 直接调用它们。
 */
import { describe, expect, it } from 'vitest';

import { PluginManifestError, parseToposPluginManifest } from '@/index.js';

const CONTROLS = ['items.list', 'items.read', 'items.import'];

function manifestWith(extra: Record<string, unknown>): string {
  return JSON.stringify({
    name: '@scope/example-plugin',
    version: '1.2.3',
    toposPlugin: {
      protocol: '1.0',
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'example',
        title: '示例能力',
        description: '用于验证仅限插件间调用的声明。',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: CONTROLS,
        surfaces: [],
        appActions: [],
        events: [],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
        ...extra,
      },
    },
  });
}

describe('declares.peerOnlyControls', () => {
  it('缺省即没有仅限插件间调用的方法；合法声明原样冻结', () => {
    expect(parseToposPluginManifest(manifestWith({})).declares.peerOnlyControls).toBeUndefined();
    const parsed = parseToposPluginManifest(manifestWith({ peerOnlyControls: ['items.import'] }));
    expect(parsed.declares.peerOnlyControls).toEqual(['items.import']);
    expect(Object.isFrozen(parsed.declares.peerOnlyControls)).toBe(true);
  });

  it('只能标注本插件 declares.controls 里声明过的方法，且不得重复', () => {
    expect(() =>
      parseToposPluginManifest(manifestWith({ peerOnlyControls: ['items.unknown'] })),
    ).toThrow(PluginManifestError);
    expect(() =>
      parseToposPluginManifest(
        manifestWith({ peerOnlyControls: ['items.import', 'items.import'] }),
      ),
    ).toThrow(PluginManifestError);
    expect(() =>
      parseToposPluginManifest(manifestWith({ peerOnlyControls: 'items.import' })),
    ).toThrow(PluginManifestError);
  });

  it('由 App 调用的来源方法不得标注为仅限插件间调用', () => {
    expect(() =>
      parseToposPluginManifest(
        manifestWith({
          peerOnlyControls: ['items.read'],
          fileSources: [{ id: 'files', title: '文件', list: 'items.list', read: 'items.read' }],
        }),
      ),
    ).toThrow(PluginManifestError);
    expect(() =>
      parseToposPluginManifest(
        manifestWith({
          peerOnlyControls: ['items.list'],
          mentionSources: [{ id: 'people', title: '候选', list: 'items.list' }],
        }),
      ),
    ).toThrow(PluginManifestError);
    expect(() =>
      parseToposPluginManifest(
        manifestWith({
          peerOnlyControls: ['items.read'],
          mentionSources: [
            { id: 'people', title: '候选', list: 'items.list', imageRead: 'items.read' },
          ],
        }),
      ),
    ).toThrow(PluginManifestError);
    expect(
      parseToposPluginManifest(
        manifestWith({
          peerOnlyControls: ['items.import'],
          fileSources: [{ id: 'files', title: '文件', list: 'items.list', read: 'items.read' }],
        }),
      ).declares.peerOnlyControls,
    ).toEqual(['items.import']);
  });
});
