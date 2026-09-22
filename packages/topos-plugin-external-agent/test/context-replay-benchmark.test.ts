import { expect, it } from 'vitest';
import {
  buildContextPacket,
  type ContextDeliveryState,
  type ConversationRecord,
} from '@/context-packet.js';

it('固定长对话回放减少重复发送字节，同时不遗漏已确认消息', () => {
  const records: ConversationRecord[] = [];
  let state: ContextDeliveryState | undefined;
  let snapshotBytes = 0;
  let incrementalBytes = 0;
  const delivered = new Set<string>();
  let omitted = 0;
  for (let index = 1; index <= 40; index++) {
    records.push({
      seq: index,
      value: { type: 'user.message', at: index, text: `message-${index} ${'x'.repeat(300)}` },
    });
    const full = buildContextPacket(records, 'CONTINUE', undefined, 'unknown');
    const incremental = buildContextPacket(records, 'CONTINUE', state, state ? 'resumed' : 'fresh');
    snapshotBytes += full.bytes;
    incrementalBytes += incremental.bytes;
    omitted += incremental.omittedIds.length + incremental.truncatedIds.length;
    for (const id of incremental.completeIds) {
      delivered.add(id);
    }
    state = {
      generation: incremental.generation,
      throughSeq: incremental.throughSeq,
      delivered: [...delivered],
      providerSessionId: 'native',
    };
  }
  expect(omitted).toBe(0);
  expect(delivered.size).toBe(40);
  expect(incrementalBytes).toBeLessThan(snapshotBytes * 0.2);
  // 确定性本地回放，不把这里的耗时或字节节省冒充真实模型性能。
  console.info(
    JSON.stringify({
      snapshotBytes,
      incrementalBytes,
      omitted,
      restoredSessions: 0,
      summaryTokens: 0,
      handoffLatency: null,
    }),
  );
});
