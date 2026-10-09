import { describe, expect, it } from 'vitest';

import { deriveMessages } from '@/session/derive.js';
import { replayEvents } from '@/session/replay.js';
import { sessionHolderEvent, sessionHolderOf } from '@/session/session-holder.js';
import type { SessionEvent } from '@/session/types.js';

function rows(values: readonly SessionEvent[]) {
  return values.map((value, index) => ({ seq: index + 1, value }));
}

describe('会话归属事实', () => {
  it('第一条有效归属为准，后写的不转让；伪造的空标识不算', () => {
    const records = rows([
      { type: 'extension', extType: 'topos.session.holder', at: 1, payload: { pluginId: '' } },
      sessionHolderEvent('@fixture/first', 2),
      sessionHolderEvent('@fixture/second', 3),
    ]);
    expect(sessionHolderOf(records)).toBe('@fixture/first');
    expect(sessionHolderOf(rows([{ type: 'user.message', text: 'x', at: 1 }]))).toBeUndefined();
  });

  it('不进模型、不上屏', () => {
    const records = rows([sessionHolderEvent('@fixture/first', 1)]);
    expect(deriveMessages('s', records).messages).toEqual([]);
    expect(
      replayEvents(records).filter(
        (event) => event.type !== 'notice' && event.type !== 'run.finished',
      ),
    ).toEqual([]);
    expect(
      replayEvents(records).some(
        (event) => event.type === 'notice' && event.code === 'topos.replay.extension',
      ),
    ).toBe(false);
  });
});
