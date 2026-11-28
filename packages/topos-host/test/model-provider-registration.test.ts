import { expect, it } from 'vitest';
import { EMPTY_MODEL_DOC } from '@topos/core';
import { mergeProviderModels, normalizedProviderUrl } from '@/model-provider-registration.js';

const source = {
  kind: 'sample',
  ownerId: '@fixture/sample',
  baseUrl: 'http://127.0.0.1:1234',
  transportBaseUrl: 'http://127.0.0.1:1234/v1',
  displayName: '示例来源',
};
it('端点身份归一并合并渠道，保留全部模型标识、默认模型与绑定，迁移幂等', () => {
  expect(normalizedProviderUrl('http://localhost:80/')).toBe('http://127.0.0.1');
  const profile = (id: string, channelId: string) => ({
    id,
    channelId,
    displayName: id,
    remoteModelId: id,
    purpose: 'chat',
    inputModalities: ['text' as const],
    outputModalities: ['text' as const],
    defaults: { purpose: 'chat' },
    fillUsage: [],
  });
  const doc = {
    ...EMPTY_MODEL_DOC,
    currentId: 'chosen',
    bindings: { example: 'chosen' },
    channels: [
      {
        id: 'a',
        providerId: 'sample',
        displayName: '甲',
        protocol: 'openai-compatible' as const,
        auth: 'none' as const,
        baseUrl: 'http://localhost:1234/v1/',
      },
      {
        id: 'b',
        providerId: 'sample',
        displayName: '乙',
        protocol: 'openai-compatible' as const,
        auth: 'none' as const,
        baseUrl: source.transportBaseUrl,
      },
    ],
    profiles: [profile('chosen', 'a'), profile('other', 'b')],
  };
  const first = mergeProviderModels(doc, source, [{ id: 'new', purpose: 'chat' }], true);
  expect(first.doc.channels).toHaveLength(1);
  expect(first.doc.profiles.map((one) => one.id)).toEqual(['chosen', 'other', expect.any(String)]);
  expect(first.doc.currentId).toBe('chosen');
  expect(first.doc.bindings).toEqual(doc.bindings);
  expect(first.doc.profiles.every((one) => one.channelId === first.id)).toBe(true);
  expect(
    mergeProviderModels(first.doc, source, [{ id: 'new', purpose: 'chat' }], true).doc,
  ).toEqual(first.doc);
});

it('未知用途仅保留真实目录，不伪造可用于对话的模型档案', () => {
  const result = mergeProviderModels(EMPTY_MODEL_DOC, source, [{ id: 'unresolved' }]);
  expect(result.doc.profiles).toEqual([]);
  expect(result.doc.channels[0]?.provider?.catalog).toEqual([{ id: 'unresolved' }]);
});
