/**
 * manifest `declares.brandIcons`：插件为自己发出的不透明产品种子声明品牌图标（协议 1.9）。
 */
import { describe, expect, it } from 'vitest';

import {
  BRAND_ICONS_MIN_PROTOCOL,
  PluginManifestError,
  parseToposPluginManifest,
} from '@/index.js';

const IMAGE = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')}`;

function manifestWith(brandIcons: unknown, protocol = '1.9'): string {
  return JSON.stringify({
    name: '@scope/example-plugin',
    version: '1.2.3',
    toposPlugin: {
      protocol,
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'example',
        title: '示例能力',
        description: '用于验证品牌图标登记。',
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
        ...(brandIcons === undefined ? {} : { brandIcons }),
      },
    },
  });
}

const ICON = { id: 'alpha', src: IMAGE };

describe('declares.brandIcons', () => {
  it('缺省即没有；合法声明原样冻结，暗色档可缺省', () => {
    expect(parseToposPluginManifest(manifestWith(undefined)).declares.brandIcons).toBeUndefined();
    const parsed = parseToposPluginManifest(
      manifestWith([ICON, { id: 'beta', src: IMAGE, darkSrc: IMAGE }]),
    );

    expect(parsed.declares.brandIcons).toEqual([ICON, { id: 'beta', src: IMAGE, darkSrc: IMAGE }]);
    expect(Object.isFrozen(parsed.declares.brandIcons?.[0])).toBe(true);
  });

  it.each([
    ['标识不合文法', [{ ...ICON, id: 'Alpha' }]],
    ['外链图像', [{ ...ICON, src: 'https://example.invalid/a.svg' }]],
    ['不是图像的 data URI', [{ ...ICON, src: 'data:text/html;base64,PGI+' }]],
    ['暗色档是外链', [{ ...ICON, darkSrc: 'https://example.invalid/a.svg' }]],
    ['图像过大', [{ ...ICON, src: `data:image/png;base64,${'A'.repeat(20_000)}` }]],
    ['未知字段', [{ ...ICON, mono: true }]],
    ['标识重复', [ICON, ICON]],
    ['不是数组', ICON],
  ])('%s 整份清单拒收', (_label, brandIcons) => {
    expect(() => parseToposPluginManifest(manifestWith(brandIcons))).toThrow(PluginManifestError);
  });

  it('协议次版本低于下限时拒收，写明需要的版本', () => {
    const { major, minor } = BRAND_ICONS_MIN_PROTOCOL;

    expect(() =>
      parseToposPluginManifest(manifestWith([ICON], `${String(major)}.${String(minor - 1)}`)),
    ).toThrow(`${String(major)}.${String(minor)}`);
  });
});
