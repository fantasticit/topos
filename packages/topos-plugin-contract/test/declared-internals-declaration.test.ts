/**
 * manifest `declares.storage` / `declares.internalTerms`：插件声明自己的数据落点与内部词。
 */
import { describe, expect, it } from 'vitest';

import {
  DECLARED_INTERNALS_MIN_PROTOCOL,
  INTERNAL_TERMS_LIMIT,
  INTERNAL_TERM_LENGTH_LIMIT,
  PluginManifestError,
  STORAGE_DECLARATION_LIMIT,
  STORAGE_PURPOSE_LIMIT,
  parseToposPluginManifest,
} from '@/index.js';

function manifestWith(
  declares: Record<string, unknown>,
  protocol = `${String(DECLARED_INTERNALS_MIN_PROTOCOL.major)}.${String(DECLARED_INTERNALS_MIN_PROTOCOL.minor)}`,
): string {
  return JSON.stringify({
    name: '@scope/example-plugin',
    version: '1.2.3',
    toposPlugin: {
      protocol,
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'example',
        title: '示例能力',
        description: '用于验证声明式内部信息。',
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
        ...declares,
      },
    },
  });
}

function rejection(declares: Record<string, unknown>, protocol?: string): string {
  try {
    parseToposPluginManifest(manifestWith(declares, protocol));
  } catch (error) {
    expect(error).toBeInstanceOf(PluginManifestError);
    return (error as Error).message;
  }
  throw new Error('应当被拒绝');
}

describe('storage 声明', () => {
  it('合法声明原样解析，dataDir 可省', () => {
    const parsed = parseToposPluginManifest(
      manifestWith({
        storage: [
          { scope: 'user', purpose: '资料库', dataDir: 'notes-dir' },
          { scope: 'workspace', purpose: '团队配置' },
        ],
      }),
    );
    expect(parsed.declares.storage).toEqual([
      { scope: 'user', purpose: '资料库', dataDir: 'notes-dir' },
      { scope: 'workspace', purpose: '团队配置' },
    ]);
    expect(Object.isFrozen(parsed.declares.storage)).toBe(true);
    expect(Object.isFrozen(parsed.declares.storage?.[0])).toBe(true);
  });

  it('缺省时没有该字段', () => {
    const parsed = parseToposPluginManifest(manifestWith({}));
    expect(parsed.declares.storage).toBeUndefined();
    expect(parsed.declares.internalTerms).toBeUndefined();
  });

  it.each([
    ['超长', [{ scope: 'user', purpose: '长'.repeat(STORAGE_PURPOSE_LIMIT + 1) }]],
    ['空串', [{ scope: 'user', purpose: '' }]],
    ['含标点', [{ scope: 'user', purpose: '资料库、扩展能力' }]],
    ['是句子', [{ scope: 'user', purpose: '存放资料库。' }]],
    ['含空白', [{ scope: 'user', purpose: '资料 库' }]],
    ['未知 scope', [{ scope: 'session', purpose: '资料库' }]],
    ['未知字段', [{ scope: 'user', purpose: '资料库', extra: 1 }]],
    ['dataDir 形状非法', [{ scope: 'user', purpose: '资料库', dataDir: '../Library' }]],
    [
      'purpose 重复',
      [
        { scope: 'user', purpose: '资料库' },
        { scope: 'workspace', purpose: '资料库' },
      ],
    ],
    [
      '超出数量上限',
      Array.from({ length: STORAGE_DECLARATION_LIMIT + 1 }, (_, i) => ({
        scope: 'user',
        purpose: `用途${String(i)}`,
      })),
    ],
  ])('拒绝%s，并指出字段路径', (_name, storage) => {
    expect(rejection({ storage })).toContain('toposPlugin.declares.storage');
  });
});

describe('internalTerms 声明', () => {
  it('合法词原样解析并冻结，词内可含空格', () => {
    const parsed = parseToposPluginManifest(
      manifestWith({ internalTerms: ['alpha', 'beta term'] }),
    );
    expect(parsed.declares.internalTerms).toEqual(['alpha', 'beta term']);
    expect(Object.isFrozen(parsed.declares.internalTerms)).toBe(true);
  });

  it.each([
    ['超长', ['长'.repeat(INTERNAL_TERM_LENGTH_LIMIT + 1)]],
    ['空串', ['']],
    ['含标点', ['团队，块']],
    ['首尾空白', [' alpha']],
    ['非字符串', [1]],
    ['重复', ['alpha', 'alpha']],
    ['超出数量上限', Array.from({ length: INTERNAL_TERMS_LIMIT + 1 }, (_, i) => `词${String(i)}`)],
  ])('拒绝%s，并指出字段路径', (_name, internalTerms) => {
    expect(rejection({ internalTerms })).toContain('toposPlugin.declares.internalTerms');
  });
});

describe('协议联动', () => {
  it.each([
    ['storage', { storage: [{ scope: 'user', purpose: '资料库' }] }],
    ['internalTerms', { internalTerms: ['alpha'] }],
  ])('用了 %s 却声称 1.0 被拒', (_name, declares) => {
    expect(rejection(declares, '1.0')).toContain('protocol');
  });

  it('空数组同样算用了新键', () => {
    expect(rejection({ internalTerms: [] }, '1.7')).toContain('protocol');
  });

  it('没用新键时旧次版本照收', () => {
    expect(parseToposPluginManifest(manifestWith({}, '1.0')).protocol).toEqual({
      major: 1,
      minor: 0,
    });
  });

  it('更高的次版本照收', () => {
    expect(
      parseToposPluginManifest(manifestWith({ internalTerms: ['alpha'] }, '1.9')).declares
        .internalTerms,
    ).toEqual(['alpha']);
  });
});
