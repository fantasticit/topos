/**
 * `extension` 这条新会话事件的**逃生舱**（协议次版本 16）。
 *
 * 抬次版本的前提是「老端遇到它只会降级，不会崩、不会误读」。`member.wakeup`（15）
 * 与 `run.settled`（14）都配了这样一条用例，本文件是同一形态的第三条。
 *
 * 「老端」在本仓库有三种具体形态，逐条取证：
 *
 *  1. **投影**（`session/derive.ts`）——查不到投影规则就整条跳过。老端按定义查不到
 *     任何扩展的规则，于是它看到的历史与增补之前**逐字相同**。
 *  2. **现场重放**（`session/replay.ts`）——落进 `default` 分支降级成一条提示，
 *     **不丢弃**。丢弃会让历史缺一块而毫无痕迹。
 *  3. **不变量校验**（`session/invariant.ts`）——一条老端不认识的事件不会让校验误报，
 *     因为它压根没派生出任何消息。
 *
 * 第四种老端（命令行的现场脱敏表）在 `packages/topos-cli` 那一侧，它是**编译期穷举**
 * 的，因此"忘了登记"根本不是一个运行期问题——加一种会话事件时它当场编译失败。
 */
import { describe, expect, it } from 'vitest';

import { deriveMessages } from '@/session/derive';
import { registerModelVisibleEvent } from '@/session/model-visible';
import { replayEvents } from '@/session/replay';
import type { ExtensionEvent, SessionEvent } from '@/session/types';
import type { StoredRecord } from '@/store/types';

function recorded(events: readonly SessionEvent[]): readonly StoredRecord<SessionEvent>[] {
  return events.map((value, offset) => ({ seq: offset + 1, value }));
}

const STRANGER: ExtensionEvent = {
  type: 'extension',
  extType: 'topos-nobody.happened',
  payload: { text: '老端从没听说过这个块' },
};

const BASELINE: readonly SessionEvent[] = [
  { type: 'system.prompt', text: '你是 Topos。' },
  { type: 'user.message', text: '开工' },
  { type: 'assistant.message', text: '好的' },
];

describe('老端遇到未登记的扩展事件', () => {
  it('投影出来的历史与增补之前逐字相同——多出来的那条不进模型，也不打乱序号之外的任何东西', () => {
    const without = deriveMessages('s1', recorded(BASELINE));
    const withStranger = deriveMessages('s1', recorded([...BASELINE, STRANGER]));

    const plain = (history: typeof without): unknown =>
      history.messages.map((message) => ({ role: message.role, content: message.content }));

    expect(plain(withStranger)).toEqual(plain(without));
    // 但**记录本身没有被跳过**：投影读到了它，`throughSeq` 因此往前走了一格。
    expect(withStranger.throughSeq).toBe(without.throughSeq + 1);
  });

  it('现场重放把它降级成一条提示而不是丢掉——历史缺一块且毫无痕迹才是最坏的坏', () => {
    const events = replayEvents(recorded([...BASELINE, STRANGER]));
    const notices = events.filter((event) => event.type === 'notice');

    expect(notices.some((event) => event.code === 'topos.replay.extension')).toBe(true);
  });

  it('反过来：登记了投影规则之后它就是模型可见的，两种处置只差一次注册', () => {
    const off = registerModelVisibleEvent<ExtensionEvent>(STRANGER.extType, (event) => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: String(event.payload.text) }],
    }));
    try {
      const history = deriveMessages('s1', recorded([...BASELINE, STRANGER]));

      expect(history.messages).toHaveLength(BASELINE.length + 1);
      expect(history.messages.at(-1)?.origin.sourceType).toBe(STRANGER.extType);
    } finally {
      off();
    }
  });
});
