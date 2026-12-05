import { describe, expect, it } from 'vitest';

import type { ModelProfile } from '@topos/core';
import type { CatalogSnapshot } from '@topos/model-catalog';

import { applySuggestion, purposeOfKind, suggestionOf, withManualSources } from '@/model-facts.js';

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

describe('suggestionOf', () => {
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

  it('请求里没带资料时沿用既有资料', () => {
    const previous = profile({ knowledge: { toolCalls: true, sources: {} } });
    const next = withManualSources(previous, profile({ contextWindow: 2000 }));
    expect(next.knowledge).toMatchObject({ toolCalls: true, sources: { contextWindow: 'manual' } });
  });
});

it('音频输入文字输出的候选按声明槽归组，不误用同为文字输出的其他用途', () => {
  expect(
    purposeOfKind('transcription', [
      {
        key: 'text-helper',
        label: '文本处理',
        requirements: {
          anyOf: [
            { purpose: 'text-helper', inputModalities: ['text'], outputModalities: ['text'] },
          ],
        },
      },
      {
        key: 'audio-text',
        label: '音频转文字',
        requirements: {
          anyOf: [
            { purpose: 'audio-text', inputModalities: ['audio'], outputModalities: ['text'] },
          ],
        },
      },
    ]),
  ).toEqual({ purpose: 'audio-text', hasConsumer: true });
  expect(purposeOfKind('transcription', [])).toEqual({
    purpose: 'transcription',
    hasConsumer: false,
  });
});
