/**
 * manifest `declares.derivedSessions`：插件登记自己的派生会话记号（G4 / U11）。
 */
import { describe, expect, it } from 'vitest';

import { PluginManifestError, parseToposPluginManifest } from '@/index.js';

function manifestWith(derivedSessions: unknown): string {
  return JSON.stringify({
    name: '@scope/example-plugin',
    version: '1.2.3',
    toposPlugin: {
      protocol: '1.0',
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'example',
        title: '示例能力',
        description: '用于验证派生会话登记。',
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
        ...(derivedSessions === undefined ? {} : { derivedSessions }),
      },
    },
  });
}

describe('派生会话记号登记', () => {
  it('解析出记号与作证标志，作证缺省为假', () => {
    const parsed = parseToposPluginManifest(
      manifestWith([{ mark: 'alpha', attested: true }, { mark: 'beta' }]),
    );

    expect(parsed.declares.derivedSessions).toEqual([
      { mark: 'alpha', attested: true },
      { mark: 'beta', attested: false },
    ]);
  });

  it('不登记即没有这个字段', () => {
    expect(
      parseToposPluginManifest(manifestWith(undefined)).declares.derivedSessions,
    ).toBeUndefined();
  });

  it.each([
    ['不合文法的记号', [{ mark: 'ab' }]],
    ['大写记号', [{ mark: 'Alpha' }]],
    ['重复记号', [{ mark: 'alpha' }, { mark: 'alpha', attested: true }]],
    ['未知字段', [{ mark: 'alpha', owner: 'x' }]],
    ['非布尔作证', [{ mark: 'alpha', attested: 'yes' }]],
    ['不是数组', { mark: 'alpha' }],
  ])('%s 整份拒收', (_label, value) => {
    expect(() => parseToposPluginManifest(manifestWith(value))).toThrow(PluginManifestError);
  });
});
