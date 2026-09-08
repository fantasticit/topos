import { expect, it } from 'vitest';
import type { SessionEvent } from '@topos/core';
import { compactExternalPending } from '@/history-replay.js';
it('旧版一万条参数进度回放为最后进度，不丢其他事件且不修改日志', () => {
  const records = Array.from({ length: 10000 }, (_, index) => ({
    value: {
      type: 'extension',
      extType: 'topos.external-agent.frame',
      at: index,
      payload: { event: { type: 'tool.pending', callId: 'turn:tool', bytes: index } },
    } as SessionEvent,
  }));
  const result = compactExternalPending(records);
  expect(result).toEqual([records.at(-1)]);
  expect(records).toHaveLength(10000);
});
