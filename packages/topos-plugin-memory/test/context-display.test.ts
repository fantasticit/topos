import { describe, expect, it } from 'vitest';

import { PRESENTATION_FIELD } from '@topos/core/extension';

import { MEMORY_CONTEXT_DISPLAY_TYPE, memoryContextDisplayEvent } from '@/display';

describe('记忆上下文现场卡片', () => {
  it('展示精确正文、作用域、命中理由、预算裁切和降级', () => {
    const event = memoryContextDisplayEvent({
      text: '模型实际读取的完整记忆正文',
      query: '本轮问题',
      runId: 'r1',
      turnId: 'r1:0',
      records: [
        {
          id: 'm1',
          revision: 3,
          scope: 'workspace',
          recall: 'relevant',
          source: 'model',
          reasons: ['lexical', 'semantic'],
        },
      ],
      budget: { limitTokens: 512, usedTokens: 120, truncated: true },
      fallback: ['embedding-timeout'],
    });

    expect(event).toMatchObject({ type: '$unknown', unknownType: MEMORY_CONTEXT_DISPLAY_TYPE });
    const display =
      event.type === '$unknown'
        ? ((event.payload as Record<string, unknown>)[PRESENTATION_FIELD] as Record<
            string,
            unknown
          >)
        : {};
    expect(JSON.stringify(display)).toContain('模型实际读取的完整记忆正文');
    expect(JSON.stringify(display)).toContain('m1@3');
    expect(JSON.stringify(display)).toContain('embedding-timeout');
    expect(display.state).toBe('已按预算截断');
  });
});
