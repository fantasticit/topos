import { describe, expect, it } from 'vitest';

import {
  EMPTY_MODEL_DOC,
  isModelCompatible,
  listModelChannels,
  removeModelChannel,
  upsertModelChannel,
  upsertModelProfile,
  type ModelBindingRequirements,
  type ModelChannel,
  type ModelProfile,
} from '@/composition';

const channel: ModelChannel = {
  id: 'channel-1',
  displayName: '本地推理',
  providerId: 'ollama',
  protocol: 'openai-compatible',
  baseUrl: 'http://127.0.0.1:11434/v1',
  auth: 'none',
};

const chat = (id: string, displayName = id): ModelProfile => ({
  id,
  channelId: channel.id,
  displayName,
  remoteModelId: 'llama3.2',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat', temperature: 0.2 },
  fillUsage: [],
});

describe('模型渠道与变体', () => {
  it.each(['not-a-url', 'file:///tmp/models'])('渠道端点拒绝非 HTTP(S) 绝对地址：%s', (baseUrl) => {
    expect(() => upsertModelChannel(EMPTY_MODEL_DOC, { ...channel, baseUrl }, undefined)).toThrow();
  });

  it('同一远端模型可以建立多个稳定 id 的配置变体', () => {
    const withChannel = upsertModelChannel(EMPTY_MODEL_DOC, channel, undefined);
    const first = upsertModelProfile(withChannel, chat('profile-a', '严谨'), undefined);
    const second = upsertModelProfile(first, chat('profile-b', '创意'), undefined);

    expect(second.profiles.map(({ id, remoteModelId }) => [id, remoteModelId])).toEqual([
      ['profile-a', 'llama3.2'],
      ['profile-b', 'llama3.2'],
    ]);
  });

  it('渠道列表只暴露密钥状态，不暴露密钥原文', () => {
    const doc = upsertModelChannel(EMPTY_MODEL_DOC, { ...channel, auth: 'bearer' }, 'sk-secret');

    expect(listModelChannels(doc)).toEqual([{ ...channel, auth: 'bearer', apiKeySet: true }]);
    expect(JSON.stringify(listModelChannels(doc))).not.toContain('sk-secret');
  });

  it('删除渠道级联清理模型、默认选择、能力绑定和密钥', () => {
    const withChannel = upsertModelChannel(EMPTY_MODEL_DOC, channel, 'secret');
    const withProfile = upsertModelProfile(withChannel, chat('profile-a'), undefined);
    const doc = {
      ...withProfile,
      currentId: 'profile-a',
      bindings: { 'slot-a': 'profile-a' },
    };

    const removed = removeModelChannel(doc, channel.id);

    expect(removed.doc).toEqual(EMPTY_MODEL_DOC);
    expect(removed.impact).toEqual({
      channelId: channel.id,
      profileIds: ['profile-a'],
      clearedCurrent: true,
      clearedBindings: ['slot-a'],
    });
  });
});

describe('用途与模态兼容性', () => {
  const renderer: ModelBindingRequirements = {
    anyOf: [
      { purpose: 'acme.render', inputModalities: ['text'], outputModalities: ['image'] },
      { purpose: 'chat', inputModalities: ['text'], outputModalities: ['image'] },
    ],
  };

  it('扩展渲染槽接受专用模型或具有相同模态的对话模型', () => {
    expect(
      isModelCompatible(
        {
          ...chat('image-chat'),
          outputModalities: ['text', 'image'],
        },
        renderer,
      ),
    ).toBe(true);
    expect(
      isModelCompatible(
        {
          ...chat('dedicated'),
          purpose: 'acme.render',
          outputModalities: ['image'],
          defaults: { purpose: 'acme.render', quality: 'high' },
        },
        renderer,
      ),
    ).toBe(true);
    expect(isModelCompatible(chat('text-only'), renderer)).toBe(false);
  });

  it('旧配置的未分类模型不能用于新选择或新绑定', () => {
    expect(
      isModelCompatible(
        {
          ...chat('legacy'),
          purpose: 'unclassified',
          defaults: { purpose: 'unclassified' },
        },
        { anyOf: [{ purpose: 'chat', outputModalities: ['text'] }] },
      ),
    ).toBe(false);
  });

  it.each([
    [
      '主对话',
      {
        anyOf: [
          {
            purpose: 'chat' as const,
            inputModalities: ['text' as const],
            outputModalities: ['text' as const],
          },
        ],
      },
      chat('chat'),
      true,
    ],
    [
      '文档读取',
      {
        anyOf: [
          {
            purpose: 'chat' as const,
            inputModalities: ['image' as const],
            outputModalities: ['text' as const],
          },
        ],
      },
      { ...chat('vision'), inputModalities: ['text', 'image'] as const },
      true,
    ],
    [
      '语义检索',
      { anyOf: [{ purpose: 'embedding' as const, inputModalities: ['text' as const] }] },
      {
        ...chat('embedding'),
        purpose: 'embedding' as const,
        defaults: { purpose: 'embedding' as const, dimensions: 768 },
      },
      true,
    ],
    [
      '示例整理',
      { anyOf: [{ purpose: 'chat' as const, outputModalities: ['text' as const] }] },
      chat('organizer'),
      true,
    ],
    [
      '重排模型不能当主对话',
      {
        anyOf: [
          {
            purpose: 'chat' as const,
            inputModalities: ['text' as const],
            outputModalities: ['text' as const],
          },
        ],
      },
      { ...chat('rerank'), purpose: 'rerank' as const, defaults: { purpose: 'rerank' as const } },
      false,
    ],
  ])('%s 的用途与模态要同时满足', (_label, requirements, profile, expected) => {
    expect(isModelCompatible(profile, requirements)).toBe(expected);
  });
});

describe('模型资料快照', () => {
  const withChannel = () => upsertModelChannel(EMPTY_MODEL_DOC, channel, undefined);

  it('资料随档案保存，保存后原样读回', () => {
    const knowledge = {
      maxOutputTokens: 128000,
      toolCalls: true,
      sources: { maxOutputTokens: 'catalog' as const },
    };
    const doc = upsertModelProfile(withChannel(), { ...chat('m'), knowledge });
    expect(doc.profiles[0]?.knowledge).toEqual(knowledge);
  });

  it.each([
    ['缺来源', { maxOutputTokens: 1 }],
    ['来源不受支持', { sources: { contextWindow: 'guess' } }],
    ['容量非法', { maxOutputTokens: 0, sources: {} }],
  ])('拒绝坏资料：%s', (_label, knowledge) => {
    expect(() =>
      upsertModelProfile(withChannel(), { ...chat('m'), knowledge } as unknown as ModelProfile),
    ).toThrow(TypeError);
  });
});
