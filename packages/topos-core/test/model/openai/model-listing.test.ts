import { describe, expect, it } from 'vitest';

import { parseModelListing } from '@/model/openai/model-listing.js';

describe('parseModelListing', () => {
  it('标准 data 数组保留既有字段', () => {
    expect(parseModelListing({ data: [{ id: 'a', owned_by: 'acme' }] })).toEqual([
      { id: 'a', ownedBy: 'acme' },
    ]);
  });

  it.each([
    [{ context_length: 200000 }],
    [{ context_window: 200000 }],
    [{ contextWindow: 200000 }],
    [{ max_input_tokens: 200000 }],
    [{ limit: { context: 200000 } }],
  ])('上下文窗口的各种写法 %#', (fields) => {
    expect(parseModelListing({ data: [{ id: 'a', ...fields }] })[0]?.contextWindow).toBe(200000);
  });

  it.each([
    [{ max_output_tokens: 8192 }],
    [{ maxTokens: 8192 }],
    [{ limit: { output: 8192 } }],
    [{ top_provider: { max_completion_tokens: 8192 } }],
  ])('最大输出的各种写法 %#', (fields) => {
    expect(parseModelListing({ data: [{ id: 'a', ...fields }] })[0]?.maxOutputTokens).toBe(8192);
  });

  it('容量不是正整数时视为没有', () => {
    expect(parseModelListing({ data: [{ id: 'a', context_length: 0 }] })).toEqual([{ id: 'a' }]);
    expect(parseModelListing({ data: [{ id: 'a', context_length: '1M' }] })).toEqual([{ id: 'a' }]);
  });

  it('输入模态只保留已知值', () => {
    const [entry] = parseModelListing({
      data: [{ id: 'a', architecture: { input_modalities: ['text', 'file', 'image'] } }],
    });
    expect(entry?.inputModalities).toEqual(['text', 'image']);
  });

  it('models 映射以键为请求 ID，非对象属性不算模型', () => {
    expect(
      parseModelListing({
        models: { alias: { id: 'canonical/name', display_name: 'Name' }, total: 1 },
      }),
    ).toEqual([{ id: 'alias', displayName: 'Name' }]);
  });

  it('data 优先于 models', () => {
    expect(parseModelListing({ data: [{ id: 'a' }], models: { b: {} } })).toEqual([{ id: 'a' }]);
  });

  it('坏行被跳过，不拖累其余', () => {
    expect(parseModelListing({ data: [null, { name: 'no id' }, { id: 'a' }] })).toEqual([
      { id: 'a' },
    ]);
  });

  it('形状不对时返回空列表', () => {
    expect(parseModelListing('nope')).toEqual([]);
    expect(parseModelListing({ object: 'list' })).toEqual([]);
  });
});
