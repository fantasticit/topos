import { describe, expect, it } from 'vitest';

import { matchProvider, resolveModelFacts, providerModelIds } from '@/resolve.js';
import type { CatalogSnapshot } from '@/types.js';

const SNAPSHOT: CatalogSnapshot = {
  schema: 1,
  version: '2026-10-30',
  providers: {
    openai: {
      hosts: ['api.openai.com'],
      models: {
        'gpt-sample': {
          n: 'GPT Sample',
          k: 'chat',
          i: ['text', 'image'],
          o: ['text'],
          c: 1050000,
          m: 128000,
          t: true,
          r: { l: ['low', 'high'] },
          d: '2026-09-22',
        },
        'plain-chat': { k: 'chat', i: ['text'], o: ['text'], c: 128000, t: true, r: false },
        'embed-sample': { k: 'embedding', i: ['text'], o: ['text'], c: 8191, e: 1536, r: false },
      },
    },
    zhipuai: {
      hosts: ['open.bigmodel.cn'],
      models: {
        'glm-sample': { k: 'chat', i: ['text'], o: ['text'], c: 1000000, m: 131072, t: true },
      },
    },
  },
  shared: {
    'glm-sample': 'zhipuai/glm-sample',
    'orphan-model': { k: 'chat', c: 4096 },
  },
};

describe('resolveModelFacts', () => {
  it('提供商与模型都精确命中时，来源为 catalog', () => {
    const facts = resolveModelFacts(SNAPSHOT, {
      remoteId: 'gpt-sample',
      providerId: 'openai',
    });
    expect(facts).toMatchObject({
      displayName: 'GPT Sample',
      kind: 'chat',
      contextWindow: 1050000,
      maxOutputTokens: 128000,
      toolCalls: true,
      thinking: { levels: ['low', 'high'] },
    });
    expect(facts.sources.contextWindow).toBe('catalog');
    expect(facts.sources.kind).toBe('catalog');
  });

  it('端点返回的字段优先，其余字段仍取资料库', () => {
    const facts = resolveModelFacts(SNAPSHOT, {
      remoteId: 'gpt-sample',
      providerId: 'openai',
      endpoint: { contextWindow: 200000 },
    });
    expect(facts.contextWindow).toBe(200000);
    expect(facts.sources.contextWindow).toBe('endpoint');
    expect(facts.maxOutputTokens).toBe(128000);
    expect(facts.sources.maxOutputTokens).toBe('catalog');
  });

  it('提供商未收录时经短 ID 回到原厂记录，来源为 canonical', () => {
    const facts = resolveModelFacts(SNAPSHOT, {
      remoteId: 'vendor/GLM-Sample:free',
      baseUrl: 'https://gateway.internal.test/v2',
    });
    expect(facts.contextWindow).toBe(1000000);
    expect(facts.sources.contextWindow).toBe('canonical');
    expect(facts.kind).toBe('chat');
  });

  it('提供商已收录但模型不在其目录时，同样走跨提供商解析', () => {
    const facts = resolveModelFacts(SNAPSHOT, { remoteId: 'glm-sample', providerId: 'openai' });
    expect(facts.sources.contextWindow).toBe('canonical');
  });

  it('日期后缀不妨碍匹配', () => {
    const facts = resolveModelFacts(SNAPSHOT, { remoteId: 'glm-sample-20261017' });
    expect(facts.contextWindow).toBe(1000000);
  });

  it('没有原厂记录时用合并记录，来源仍是 canonical', () => {
    const facts = resolveModelFacts(SNAPSHOT, { remoteId: 'orphan-model' });
    expect(facts.contextWindow).toBe(4096);
    expect(facts.sources.contextWindow).toBe('canonical');
  });

  it('未收录时只有名称能给出用途，能力字段一律缺席', () => {
    const facts = resolveModelFacts(SNAPSHOT, { remoteId: 'tts-1-hd-1106' });
    expect(facts.kind).toBe('speech');
    expect(facts.sources).toEqual({ kind: 'name' });
    expect(facts.contextWindow).toBeUndefined();
    expect(facts.inputModalities).toBeUndefined();
  });

  it('名称也判断不了时类型是 unknown 且没有来源', () => {
    const facts = resolveModelFacts(SNAPSHOT, { remoteId: 'openpangu-2.0-pro' });
    expect(facts.kind).toBe('unknown');
    expect(facts.sources).toEqual({});
  });

  it('资料明确不支持思考时，thinking 缺席而来源在场', () => {
    const facts = resolveModelFacts(SNAPSHOT, { remoteId: 'plain-chat', providerId: 'openai' });
    expect(facts.thinking).toBeUndefined();
    expect(facts.sources.thinking).toBe('catalog');
  });

  it('未知的思考能力连来源都没有', () => {
    const facts = resolveModelFacts(SNAPSHOT, { remoteId: 'glm-sample', providerId: 'zhipuai' });
    expect(facts.sources.thinking).toBeUndefined();
  });

  it('嵌入模型只有向量维度，没有最大输出', () => {
    const facts = resolveModelFacts(SNAPSHOT, { remoteId: 'embed-sample', providerId: 'openai' });
    expect(facts.dimensions).toBe(1536);
    expect(facts.maxOutputTokens).toBeUndefined();
  });
});

describe('matchProvider', () => {
  it('别名先于地址', () => {
    expect(matchProvider(SNAPSHOT, { providerId: 'zhipu' })).toBe('zhipuai');
  });

  it('自定义渠道按地址主机匹配', () => {
    expect(
      matchProvider(SNAPSHOT, { providerId: 'custom', baseUrl: 'https://api.openai.com/v1' }),
    ).toBe('openai');
  });

  it('认不出时不猜', () => {
    expect(matchProvider(SNAPSHOT, { baseUrl: 'not a url' })).toBeUndefined();
    expect(matchProvider(SNAPSHOT, { providerId: 'custom' })).toBeUndefined();
  });
});

describe('providerModelIds', () => {
  it('列出匹配提供商的全部模型键', () => {
    expect(providerModelIds(SNAPSHOT, { providerId: 'zhipu' })).toEqual(['glm-sample']);
  });

  it('未收录的提供商给空列表', () => {
    expect(providerModelIds(SNAPSHOT, { providerId: 'custom' })).toEqual([]);
  });
});
