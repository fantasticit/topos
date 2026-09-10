import { expect, it, vi } from 'vitest';
import { replayEvents } from '@/session/replay.js';
import type { SessionEvent } from '@/session/types.js';
import type { StoredRecord } from '@/store/types.js';

it('宿主可注入扩展事件的界面投影，缺省行为与重放收尾不变', () => {
  const record = {
    seq: 1,
    value: { type: 'extension', extType: 'extra.reply', payload: { text: '记录中的正文' }, at: 1 },
  } as StoredRecord<SessionEvent>;
  const projectExtension = vi.fn(() => [
    {
      type: 'message.delta' as const,
      channel: 'answer' as const,
      text: '记录中的正文',
      messageId: 'custom',
    },
  ]);
  const events = replayEvents([record], { projectExtension });
  expect(projectExtension).toHaveBeenCalledWith(record.value, expect.any(String));
  expect(events[0]).toMatchObject({
    type: 'message.delta',
    text: record.value.type === 'extension' ? record.value.payload.text : undefined,
  });
  expect(events.at(-1)).toMatchObject({ type: 'run.finished' });
  expect(replayEvents([record])[0]?.type).toBe('notice');
});
