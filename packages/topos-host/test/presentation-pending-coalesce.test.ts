import { expect, it } from 'vitest';
import type { SessionEvent } from '@topos/core';
import { compactPresentationPending } from '@/history-replay.js';

function sealedFrame(index: number, frame: Record<string, unknown>) {
  return {
    value: {
      type: 'extension',
      extType: 'plugin.p_eA.presentation',
      at: index,
      payload: {},
      modelProjection: { version: 1, kind: 'none' },
      uiPresentation: { version: 1, kind: 'agent-events', events: [frame] },
    } as unknown as SessionEvent,
  };
}

it('一万条封存的参数进度回放为最后进度，不丢其他事件且不修改日志', () => {
  const records = Array.from({ length: 10000 }, (_, index) =>
    sealedFrame(index, { type: 'tool.pending', callId: 'turn:tool', bytes: index }),
  );
  const other = sealedFrame(10001, { type: 'notice', level: 'info', message: '别的帧' });
  const unsealed = {
    value: {
      type: 'extension',
      extType: 'plugin.p_eA.raw',
      at: 1,
      payload: { event: { type: 'tool.pending', callId: 'turn:tool' } },
    } as SessionEvent,
  };
  const result = compactPresentationPending([...records, other, unsealed]);

  // 判据只看封存的展示判定：载荷里自称是进度帧的未封存事件不归这条规矩管。
  expect(result).toEqual([records.at(-1), other, unsealed]);
  expect(records).toHaveLength(10000);
});
