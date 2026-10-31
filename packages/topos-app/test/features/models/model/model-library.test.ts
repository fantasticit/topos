import { describe, expect, it } from 'vitest';

import {
  composerCapabilityLabel,
  formatTokenCount,
  inputModalitiesLabel,
  thinkingLabel,
  thinkingLevelsLabel,
} from '@/features/models/model/model-capability.js';
import { backfillChoicesOf, backfillModels } from '@/features/models/model/model-backfill.js';
import {
  EMPTY_FILTERS,
  libraryGroups,
  needsPurposeConfirmation,
} from '@/features/models/model/model-library.js';
import { CORE_MODEL_PURPOSE_OPTIONS } from '@/features/models/model/model-purpose-options.js';
import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';

const MODEL: ListedModel = {
  id: 'p1',
  channelId: 'c1',
  channelDisplayName: 'OpenAI',
  displayName: 'GPT-6 Sol',
  remoteModelId: 'gpt-6-sol',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  references: [],
};

const CHANNEL: ListedModelChannel = {
  id: 'c1',
  displayName: 'OpenAI',
  protocol: 'openai-compatible',
  baseUrl: 'https://127.0.0.1:1/v1',
  auth: 'bearer',
  apiKeySet: true,
};

function groupsOf(models: readonly ListedModel[], filters = EMPTY_FILTERS) {
  return libraryGroups({
    models,
    channels: [CHANNEL],
    options: CORE_MODEL_PURPOSE_OPTIONS,
    view: 'purpose',
    filters,
  });
}

describe('能力摘要', () => {
  it('容量缩写到量级', () => {
    expect(formatTokenCount(1_050_000)).toBe('1.05M');
    expect(formatTokenCount(1_000_000)).toBe('1M');
    expect(formatTokenCount(128_000)).toBe('128K');
    expect(formatTokenCount(800)).toBe('800');
  });

  it('档位三个以内逐个列出，再多写首尾，关闭档放最前', () => {
    expect(thinkingLevelsLabel(['low', 'high', 'max'])).toBe('低 · 高 · 最高');
    expect(thinkingLevelsLabel(['none', 'low', 'medium', 'high', 'xhigh', 'max'])).toBe(
      '关闭 · 低 → 最高',
    );
  });

  it('思考三态：都缺席是未知，只有来源是不支持，空对象是支持', () => {
    expect(thinkingLabel(MODEL)).toBe('—');
    expect(thinkingLabel({ ...MODEL, knowledge: { sources: {} } })).toBe('—');
    expect(thinkingLabel({ ...MODEL, knowledge: { sources: { thinking: 'catalog' } } })).toBe(
      '不支持',
    );
    expect(
      thinkingLabel({ ...MODEL, knowledge: { thinking: {}, sources: { thinking: 'catalog' } } }),
    ).toBe('支持');
    expect(
      thinkingLabel({
        ...MODEL,
        thinking: {
          kind: 'levels',
          mapping: 'reasoning_effort',
          defaultValue: 'high',
          options: [],
        },
      }),
    ).toBe('已配置');
  });

  it('推断的思考能力带 ≈，与确凿值可区分', () => {
    const knowledge = { thinking: { toggle: true }, sources: { thinking: 'canonical' as const } };
    expect(thinkingLabel({ ...MODEL, knowledge })).toBe('≈支持');
  });

  it('存量配置里的 text 不当事实：没有来源时写未知', () => {
    expect(inputModalitiesLabel(MODEL)).toBe('—');
    expect(
      inputModalitiesLabel({ ...MODEL, knowledge: { sources: { inputModalities: 'catalog' } } }),
    ).toBe('文本');
    expect(inputModalitiesLabel({ ...MODEL, inputModalities: ['text', 'image'] })).toBe('图像');
  });

  it('输入框菜单说得出未知，也区分推断', () => {
    expect(composerCapabilityLabel(MODEL)).toBe('上下文未知');
    expect(
      composerCapabilityLabel({
        ...MODEL,
        contextWindow: 1_000_000,
        knowledge: { thinking: { toggle: true }, sources: { contextWindow: 'canonical' } },
      }),
    ).toBe('≈1M · 思考');
  });
});

describe('模型库分组', () => {
  it('用途有疑问的排最前，闲置用途归入其他', () => {
    const groups = groupsOf([
      MODEL,
      { ...MODEL, id: 'p2', suggestion: { purpose: 'speech', sources: { purpose: 'name' } } },
      { ...MODEL, id: 'p3', purpose: 'speech' },
      { ...MODEL, id: 'p4', purpose: 'embedding' },
    ]);

    expect(groups.map((group) => group.key)).toEqual(['confirm', 'chat', 'embedding', 'idle']);
    expect(groups[0]?.models.map((model) => model.id)).toEqual(['p2']);
    expect(groups[3]?.models.map((model) => model.id)).toEqual(['p3']);
  });

  it('待分类的存量模型也算待确认', () => {
    expect(needsPurposeConfirmation({ ...MODEL, purpose: 'unclassified' })).toBe(true);
    expect(needsPurposeConfirmation(MODEL)).toBe(false);
  });

  it('只有资料或展示差异的建议不算用途有疑问', () => {
    expect(
      needsPurposeConfirmation({
        ...MODEL,
        suggestion: { contextWindow: 1, sources: { contextWindow: 'catalog' } },
      }),
    ).toBe(false);
  });

  it('搜索同时匹配名称与标识，能力筛选取交集', () => {
    const vision = { ...MODEL, id: 'p2', inputModalities: ['text', 'image'] as const };
    const models = [MODEL, vision];

    expect(groupsOf(models, { ...EMPTY_FILTERS, query: 'GPT-6-SOL' })[0]?.models).toHaveLength(2);
    expect(groupsOf(models, { ...EMPTY_FILTERS, vision: true })[0]?.models).toEqual([vision]);
    expect(groupsOf(models, { ...EMPTY_FILTERS, vision: true, thinking: true })).toEqual([]);
  });
});

describe('补全清单缺省勾选', () => {
  it('确凿来源缺省勾选，原厂推断与名称判断不勾', () => {
    const choices = backfillChoicesOf({
      ...MODEL,
      suggestion: {
        purpose: 'speech',
        contextWindow: 1_000_000,
        inputModalities: ['text', 'image'],
        sources: { purpose: 'name', contextWindow: 'canonical', inputModalities: 'catalog' },
      },
    });

    expect(Object.fromEntries(choices.map((one) => [one.field, one.checked]))).toEqual({
      purpose: false,
      contextWindow: false,
      inputModalities: true,
    });
  });

  it('建议字段全部已忽略时不再提醒，只差展示资料的仍然提醒', () => {
    const dismissed = {
      ...MODEL,
      knowledge: { sources: {}, dismissed: ['contextWindow'] },
      suggestion: { contextWindow: 1_000_000, sources: { contextWindow: 'canonical' as const } },
    };
    const displayOnly = { ...MODEL, id: 'p2', suggestion: { sources: {} } };
    const pending = {
      ...dismissed,
      id: 'p3',
      suggestion: {
        contextWindow: 1_000_000,
        purpose: 'speech',
        sources: { contextWindow: 'canonical' as const, purpose: 'catalog' as const },
      },
    };

    expect(backfillModels([dismissed, displayOnly, pending]).map((one) => one.id)).toEqual([
      'p2',
      'p3',
    ]);
  });

  it('没有建议的模型不进清单', () => {
    expect(backfillModels([MODEL])).toEqual([]);
  });
});
