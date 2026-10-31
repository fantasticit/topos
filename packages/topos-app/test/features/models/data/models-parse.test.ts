import { describe, expect, it } from 'vitest';

import { catalogListingOf, manualCandidate } from '@/features/models/model/model-catalog.js';
import { asModelDoc } from '@/features/models/data/models-parse.js';
import { profileDraftOf } from '@/features/models/ui/model-profile-form.js';

const PROFILE = {
  id: 'p1',
  channelId: 'c1',
  remoteModelId: 'glm-5.2',
  purpose: 'chat',
  inputModalities: ['text', 'pdf'],
  outputModalities: ['text'],
};

describe('模型资料读回', () => {
  it('knowledge 读回并由编辑草稿带回，否则一次改名就把资料清空', () => {
    const knowledge = {
      maxOutputTokens: 131_072,
      toolCalls: true,
      thinking: { levels: ['high', 'max'], toggle: true },
      sources: { contextWindow: 'canonical', bogus: 'made-up' },
    };
    const [model] = asModelDoc({ profiles: [{ ...PROFILE, knowledge }] }).profiles;

    expect(model?.knowledge).toEqual({
      maxOutputTokens: 131_072,
      toolCalls: true,
      thinking: { levels: ['high', 'max'], toggle: true },
      sources: { contextWindow: 'canonical' },
    });
    expect(profileDraftOf(model!).knowledge).toEqual(model?.knowledge);
  });

  it('已忽略的字段读回，否则改名后提示条会重新出现', () => {
    const knowledge = { sources: {}, dismissed: ['contextWindow', 7] };

    const [model] = asModelDoc({ profiles: [{ ...PROFILE, knowledge }] }).profiles;

    expect(model?.knowledge?.dismissed).toEqual(['contextWindow']);
  });

  it('suggestion 读回，缺席时不凭空生成；pdf 不是模态', () => {
    const [plain, suggested] = asModelDoc({
      profiles: [
        PROFILE,
        {
          ...PROFILE,
          id: 'p2',
          suggestion: {
            purpose: 'speech',
            contextWindow: 1_000_000,
            inputModalities: ['text', 'pdf'],
            sources: { purpose: 'name', contextWindow: 'canonical' },
          },
        },
      ],
    }).profiles;

    expect(plain?.suggestion).toBeUndefined();
    expect(plain?.inputModalities).toEqual(['text']);
    expect(suggested?.suggestion).toEqual({
      purpose: 'speech',
      contextWindow: 1_000_000,
      inputModalities: ['text'],
      sources: { purpose: 'name', contextWindow: 'canonical' },
    });
  });
});

describe('目录候选解析', () => {
  it('读出新返回形状，缺 id 的行丢弃', () => {
    const listing = catalogListingOf({
      entries: [
        {
          id: 'gpt-6-sol',
          displayName: 'GPT-6 Sol',
          kind: 'chat',
          contextWindow: 1_050_000,
          purpose: 'chat',
          hasConsumer: true,
          configuredCount: 2,
          sources: { contextWindow: 'catalog' },
        },
        { displayName: '没有 id' },
      ],
      degraded: '连接超时',
      catalogVersion: '2026-10-30',
    });

    expect(listing.entries.map((entry) => entry.id)).toEqual(['gpt-6-sol']);
    expect(listing.entries[0]).toMatchObject({ contextWindow: 1_050_000, configuredCount: 2 });
    expect(listing.degraded).toBe('连接超时');
    expect(listing.catalogVersion).toBe('2026-10-30');
  });

  it('不认识的类型落到未知，坏的思考配置不进候选', () => {
    const [entry] = catalogListingOf({
      entries: [{ id: 'x', kind: 'hologram', suggestedThinking: { kind: 'nonsense' } }],
    }).entries;

    expect(entry?.kind).toBe('unknown');
    expect(entry?.suggestedThinking).toBeUndefined();
    expect(entry?.purpose).toBeUndefined();
  });

  it('形状不对时是空列表，不抛', () => {
    expect(catalogListingOf([{ id: 'old-shape' }]).entries).toEqual([]);
    expect(catalogListingOf(null).entries).toEqual([]);
  });

  it('手动输入的 ID 没有用途，必须由用户选择', () => {
    expect(manualCandidate('my-model').purpose).toBeUndefined();
  });
});
