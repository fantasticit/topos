import { describe, expect, it } from 'vitest';

import type { ModelBindingSlot, ModelProfile } from '@topos/core';
import type { CatalogSnapshot } from '@topos/model-catalog';

import {
  applySuggestion,
  candidateOf,
  purposeOfKind,
  suggestionOf,
  withManualSources,
} from '@/model-facts.js';

const SLOT: ModelBindingSlot = {
  key: 'acme:painter',
  label: '样本绘图',
  requirements: {
    anyOf: [
      { purpose: 'chat', outputModalities: ['image'] },
      { purpose: 'acme-paint', outputModalities: ['image'] },
    ],
  },
};

const SNAPSHOT: CatalogSnapshot = {
  schema: 1,
  version: '2026-10-30',
  providers: {
    openai: {
      models: {
        smart: {
          n: 'Smart',
          k: 'chat',
          i: ['text', 'image'],
          o: ['text'],
          c: 1000000,
          m: 128000,
          t: true,
          r: { l: ['low', 'high'] },
        },
        painter: { k: 'image', i: ['text'], o: ['image'] },
      },
    },
  },
  shared: { 'gateway-smart': 'openai/smart' },
};

const profile = (overrides: Partial<ModelProfile> = {}): ModelProfile => ({
  id: 'p',
  channelId: 'c',
  displayName: 'smart',
  remoteModelId: 'smart',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  fillUsage: [],
  ...overrides,
});

const OPENAI = { providerId: 'openai' };

describe('purposeOfKind', () => {
  it('内置类型就是用途', () => {
    expect(purposeOfKind('embedding', [])).toEqual({ purpose: 'embedding', hasConsumer: true });
  });

  it('生成类用途来自插件槽，跳过对话用途', () => {
    expect(purposeOfKind('image', [SLOT])).toEqual({ purpose: 'acme-paint', hasConsumer: true });
  });

  it('没有插件声明时用类型当开放用途键，并报告没有消费者', () => {
    expect(purposeOfKind('image', [])).toEqual({ purpose: 'image', hasConsumer: false });
    expect(purposeOfKind('speech', [SLOT])).toEqual({ purpose: 'speech', hasConsumer: false });
  });

  it('未识别时没有用途，由用户选择', () => {
    expect(purposeOfKind('unknown', [SLOT])).toEqual({ hasConsumer: true });
  });
});

describe('candidateOf', () => {
  const target = { ...OPENAI, snapshot: SNAPSHOT, slots: [SLOT] };

  it('精确命中时带思考配置', () => {
    const candidate = candidateOf(target, 'smart', undefined, 2);
    expect(candidate).toMatchObject({
      id: 'smart',
      purpose: 'chat',
      hasConsumer: true,
      configuredCount: 2,
      suggestedThinking: { kind: 'levels', mapping: 'reasoning_effort', defaultValue: 'high' },
    });
  });

  it('跨提供商命中时不带思考配置', () => {
    const candidate = candidateOf(
      { snapshot: { ...SNAPSHOT, shared: { 'gateway-smart': 'openai/smart' } }, slots: [] },
      'vendor/gateway-smart',
      undefined,
      0,
    );
    expect(candidate.thinking).toEqual({ levels: ['low', 'high'] });
    expect(candidate.suggestedThinking).toBeUndefined();
  });
});

describe('suggestionOf', () => {
  it('存量档案缺的字段都进建议', () => {
    const suggestion = suggestionOf(profile(), OPENAI, SNAPSHOT, [SLOT]);
    expect(suggestion).toMatchObject({
      contextWindow: 1000000,
      inputModalities: ['text', 'image'],
      thinking: { kind: 'levels' },
      knowledge: { maxOutputTokens: 128000, toolCalls: true, catalogVersion: '2026-10-30' },
      sources: { contextWindow: 'catalog', inputModalities: 'catalog', thinking: 'catalog' },
    });
    expect(suggestion?.purpose).toBeUndefined();
  });

  it('来源标着手动的字段不进建议', () => {
    const suggestion = suggestionOf(
      profile({ knowledge: { sources: { inputModalities: 'manual' } } }),
      OPENAI,
      SNAPSHOT,
      [],
    );
    expect(suggestion?.inputModalities).toBeUndefined();
  });

  it('升级前手填的上下文窗口没有来源记录，同样不动', () => {
    const suggestion = suggestionOf(profile({ contextWindow: 4096 }), OPENAI, SNAPSHOT, []);
    expect(suggestion?.contextWindow).toBeUndefined();
  });

  it('已有思考配置时不再建议', () => {
    const suggestion = suggestionOf(profile({ thinking: { kind: 'fixed' } }), OPENAI, SNAPSHOT, []);
    expect(suggestion?.thinking).toBeUndefined();
  });

  it('已是其他用途的档案不改用途：提供该用途的插件停用时不能把它写坏', () => {
    const suggestion = suggestionOf(
      profile({
        displayName: 'x',
        remoteModelId: 'painter',
        purpose: 'acme-paint',
        defaults: { purpose: 'acme-paint' },
      }),
      OPENAI,
      SNAPSHOT,
      [],
    );
    expect(suggestion?.purpose).toBeUndefined();
  });

  it('用途与资料不符时给出建议并带来源', () => {
    const suggestion = suggestionOf(
      profile({ displayName: 'x', remoteModelId: 'painter' }),
      OPENAI,
      SNAPSHOT,
      [SLOT],
    );
    expect(suggestion).toMatchObject({ purpose: 'acme-paint', sources: { purpose: 'catalog' } });
    expect(suggestion?.thinking).toBeUndefined();
  });

  it('跨提供商的窗口带 canonical 来源，供界面默认不勾选', () => {
    const suggestion = suggestionOf(
      profile({ remoteModelId: 'gateway-smart' }),
      { baseUrl: 'https://gateway.internal.test/v2' },
      SNAPSHOT,
      [],
    );
    expect(suggestion?.sources.contextWindow).toBe('canonical');
    expect(suggestion?.thinking).toBeUndefined();
  });

  it('按名称判断的用途也进建议，来源是 name', () => {
    const suggestion = suggestionOf(
      profile({ remoteModelId: 'tts-1-hd-1106' }),
      OPENAI,
      SNAPSHOT,
      [],
    );
    expect(suggestion).toMatchObject({ purpose: 'speech', sources: { purpose: 'name' } });
  });

  it('什么都对得上时没有建议', () => {
    const first = suggestionOf(profile(), OPENAI, SNAPSHOT, []);
    const applied = applySuggestion(profile(), first!, [
      'inputModalities',
      'contextWindow',
      'thinking',
      'knowledge',
    ]);
    expect(suggestionOf(applied!, OPENAI, SNAPSHOT, [])).toBeUndefined();
  });

  it('什么都不知道的模型没有建议', () => {
    const suggestion = suggestionOf(
      profile({ remoteModelId: 'openpangu-2.0-pro' }),
      OPENAI,
      SNAPSHOT,
      [],
    );
    expect(suggestion).toBeUndefined();
  });
});

describe('applySuggestion', () => {
  const suggestion = suggestionOf(profile(), OPENAI, SNAPSHOT, [])!;

  it('只写选中的字段，并记录来源', () => {
    const next = applySuggestion(profile(), suggestion, ['contextWindow']);
    expect(next?.contextWindow).toBe(1000000);
    expect(next?.inputModalities).toEqual(['text']);
    expect(next?.thinking).toBeUndefined();
    expect(next?.knowledge?.sources).toEqual({ contextWindow: 'catalog' });
  });

  it('一个字段都没选中时不改', () => {
    expect(applySuggestion(profile(), suggestion, ['nonexistent'])).toBeUndefined();
  });

  it('用途改变时重置参数，且非对话用途不留思考配置', () => {
    const current = profile({
      thinking: { kind: 'fixed' },
      defaults: { purpose: 'chat', temperature: 0.2 },
    });
    const next = applySuggestion(
      current,
      { purpose: 'speech', knowledge: { sources: {} }, sources: { purpose: 'name' } },
      ['purpose'],
    );
    expect(next).toMatchObject({ purpose: 'speech', defaults: { purpose: 'speech' } });
    expect(next?.thinking).toBeUndefined();
    expect(next?.defaults).not.toHaveProperty('temperature');
  });
});

describe('withManualSources', () => {
  it('改过的字段记为手动，其余来源不动', () => {
    const previous = profile({
      contextWindow: 1000,
      knowledge: { sources: { contextWindow: 'catalog', inputModalities: 'catalog' } },
    });
    const next = withManualSources(previous, { ...previous, contextWindow: 2000 });
    expect(next.knowledge?.sources).toEqual({
      contextWindow: 'manual',
      inputModalities: 'catalog',
    });
  });

  it('只改名字时不产生手动来源', () => {
    const previous = profile();
    expect(
      withManualSources(previous, { ...previous, displayName: '新名字' }).knowledge,
    ).toBeUndefined();
  });

  it('请求里没带资料时沿用既有资料', () => {
    const previous = profile({ knowledge: { toolCalls: true, sources: {} } });
    const next = withManualSources(previous, profile({ contextWindow: 2000 }));
    expect(next.knowledge).toMatchObject({ toolCalls: true, sources: { contextWindow: 'manual' } });
  });
});
