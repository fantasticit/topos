import { describe, expect, it } from 'vitest';

import { suggestThinking } from '@/thinking.js';
import type { ModelFacts } from '@/types.js';

function facts(thinking: ModelFacts['thinking'], source: 'catalog' | 'canonical' = 'catalog') {
  return { kind: 'chat', thinking, sources: { thinking: source } } as ModelFacts;
}

describe('suggestThinking', () => {
  it('canonical 来源一律不生成配置', () => {
    expect(
      suggestThinking(facts({ levels: ['low', 'high'] }, 'canonical'), 'openai'),
    ).toBeUndefined();
  });

  it('只有档位时映射 reasoning_effort，默认取 high', () => {
    expect(suggestThinking(facts({ levels: ['low', 'high', 'max'] }), 'openai')).toMatchObject({
      kind: 'levels',
      mapping: 'reasoning_effort',
      defaultValue: 'high',
    });
  });

  it('没有 high 时取可用档位的中间一档', () => {
    expect(suggestThinking(facts({ levels: ['low', 'medium', 'max'] }), 'openai')).toMatchObject({
      defaultValue: 'medium',
    });
  });

  it('none 档是显式关闭', () => {
    const config = suggestThinking(facts({ levels: ['none', 'high'] }), 'openai');
    expect(config).toMatchObject({
      options: expect.arrayContaining([
        expect.objectContaining({ value: 'none', enabled: false, off: true }),
      ]),
    });
  });

  it('开关加档位按提供商映射，且补一个关闭项', () => {
    const config = suggestThinking(facts({ toggle: true, levels: ['high', 'max'] }), 'deepseek');
    expect(config).toMatchObject({ mapping: 'thinking.type+reasoning_effort' });
    expect(config).toMatchObject({
      options: expect.arrayContaining([expect.objectContaining({ enabled: false, off: true })]),
    });
  });

  it('百炼的开关参数是 enable_thinking', () => {
    expect(suggestThinking(facts({ toggle: true }), 'alibaba-cn')).toEqual({
      kind: 'toggle',
      mapping: 'enable_thinking',
      defaultValue: 'enabled',
    });
  });

  it('提供商未知时不知道开关用哪个参数，不生成配置', () => {
    expect(suggestThinking(facts({ toggle: true }), undefined)).toBeUndefined();
    expect(suggestThinking(facts({ toggle: true, levels: ['high'] }), undefined)).toBeUndefined();
  });

  it('只有预算或没有细节时不生成配置', () => {
    expect(suggestThinking(facts({ budget: true }), 'openai')).toBeUndefined();
    expect(suggestThinking(facts({}), 'openai')).toBeUndefined();
  });
});
