/**
 * manifest `declares.deferred`：插件声明哪些工具与提示词节可以延迟加载。
 */
import { describe, expect, it } from 'vitest';

import { DEFERRED_MIN_PROTOCOL, PluginManifestError, parseToposPluginManifest } from '@/index.js';

const CURRENT = `${String(DEFERRED_MIN_PROTOCOL.major)}.${String(DEFERRED_MIN_PROTOCOL.minor)}`;

function manifestWith(declares: Record<string, unknown>, protocol = CURRENT): string {
  return JSON.stringify({
    name: '@scope/example-plugin',
    version: '1.2.3',
    toposPlugin: {
      protocol,
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'example',
        title: '示例能力',
        description: '用于验证延迟加载声明。',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [{ id: 'example_a' }, { id: 'example_b' }, { id: 'example_c' }],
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

const GROUP = {
  id: 'example-group',
  summary: '示例能力甲的一句话说明。',
  tools: ['example_a', 'example_b'],
  prompts: ['example-section'],
};

describe('deferred 声明', () => {
  it('合法声明原样解析并冻结，title 可省', () => {
    const parsed = parseToposPluginManifest(
      manifestWith({
        deferred: [
          GROUP,
          { ...GROUP, id: 'other', title: '乙', tools: ['example_c'], prompts: [] },
        ],
      }),
    );
    expect(parsed.declares.deferred).toEqual([
      GROUP,
      { id: 'other', title: '乙', summary: GROUP.summary, tools: ['example_c'], prompts: [] },
    ]);
    expect(Object.isFrozen(parsed.declares.deferred)).toBe(true);
    expect(Object.isFrozen(parsed.declares.deferred?.[0]?.tools)).toBe(true);
  });

  it('缺省时没有该字段', () => {
    expect(parseToposPluginManifest(manifestWith({})).declares.deferred).toBeUndefined();
  });

  it('协议低于门槛即拒收', () => {
    expect(rejection({ deferred: [GROUP] }, '1.9')).toContain('deferred');
  });

  it('组内工具必须是 declares.tools 的子集', () => {
    expect(rejection({ deferred: [{ ...GROUP, tools: ['example_x'] }] })).toContain('example_x');
  });

  it('一件工具至多属于一组', () => {
    const second = { ...GROUP, id: 'second', tools: ['example_b'] };
    expect(rejection({ deferred: [GROUP, second] })).toContain('example_b');
  });

  it('组名在插件内唯一', () => {
    const second = { ...GROUP, tools: ['example_c'] };
    expect(rejection({ deferred: [GROUP, second] })).toContain('example-group');
  });

  it('组名语法、空工具表、重复工具、缺摘要、未知键都拒收', () => {
    expect(rejection({ deferred: [{ ...GROUP, id: 'Bad_Key' }] })).toContain('id');
    expect(rejection({ deferred: [{ ...GROUP, tools: [] }] })).toContain('tools');
    expect(rejection({ deferred: [{ ...GROUP, tools: ['example_a', 'example_a'] }] })).toContain(
      'tools',
    );
    expect(rejection({ deferred: [{ ...GROUP, summary: undefined }] })).toContain('summary');
    expect(rejection({ deferred: [{ ...GROUP, extra: true }] })).toContain('extra');
    expect(rejection({ deferred: [{ ...GROUP, prompts: ['dup', 'dup'] }] })).toContain('prompts');
  });
});

describe('平台保留的工具名', () => {
  it('插件不得把工具命名为平台的加载工具名：只拒这一份清单', () => {
    const message = rejection({ tools: [{ id: 'example_a' }, { id: 'load_capability' }] });
    expect(message).toContain('load_capability');
  });
});
