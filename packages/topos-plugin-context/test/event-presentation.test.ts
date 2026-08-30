import { describe, expect, it } from 'vitest';
import { CONTEXT_EVENT_PRESENTATION } from '@/event-presentation';

describe('上下文用量终端贡献', () => {
  it('估算、上限、阈值都保留并标记需要注意', () => {
    const lines = CONTEXT_EVENT_PRESENTATION.summarize({
      type: 'context.pressure',
      estimatedTokens: 8200,
      limitTokens: 10000,
      thresholdRatio: 0.8,
      thresholdTokens: 8000,
    });
    for (const fact of ['8200', '10000', '80%', '8000']) {
      expect(lines?.[0]?.text).toContain(fact);
    }
    expect(lines?.[0]?.tone).toBe('warning');
  });
});
