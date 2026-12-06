import { describe, expect, it, vi } from 'vitest';
import {
  historyMessageFor,
  readHistoryFor,
  type HistoryRead,
} from '@/features/conversation/model/history-actions.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

/*
 * 守的不变量：
 *  1. 用户行与历史提问带着同一个提交时刻（宿主写帧与写日志用的是同一个 `at`）。按「时刻 +
 *     正文」唯一对上时，展示与历史条数不一致（运行中刚落的一行、插入的外部发言）也能
 *     定位，不再报「位置暂不可确认」；对不上或不唯一时仍按旧的整份对齐判，不猜。
 *  2. 同一份转录（行数组身份不变）里打开多条消息的菜单，只向宿主读一次历史。
 */
const user = (id: string, text: string, at?: number): GuiRow => ({
  id,
  role: 'user',
  text,
  kind: 'text',
  seq: 1,
  frozen: true,
  ...(at === undefined ? {} : { at }),
});
const reply = (id: string, text: string): GuiRow => ({
  id,
  role: 'assistant',
  text,
  kind: 'text',
  seq: 1,
  frozen: true,
});
const anchor = (seq: number) => ({ seq, messageId: `log-${String(seq)}`, historyRevision: 9 });
const history: HistoryRead = {
  historyRevision: 9,
  messages: [
    { role: 'user', text: '继续', at: 1000, anchor: anchor(11) },
    { role: 'assistant', text: '第一轮', anchor: anchor(15) },
    { role: 'user', text: '继续', at: 2000, anchor: anchor(55) },
    { role: 'assistant', text: '第二轮', anchor: anchor(74) },
  ],
};

describe('按提交时刻对齐历史', () => {
  it('转录末尾多出一条尚未写进历史的提问时，前面的消息仍能定位', () => {
    const rows = [
      user('u1', '继续', 1000),
      reply('a1', '第一轮'),
      user('u2', '继续', 2000),
      reply('a2', '第二轮'),
      user('u3', '刚发出的', 3000),
    ];
    expect(historyMessageFor(rows, history, 'u2', 'user')?.anchor.seq).toBe(55);
    expect(historyMessageFor(rows, history, 'a1', 'assistant')?.anchor.seq).toBe(15);
    expect(historyMessageFor(rows, history, 'u3', 'user')).toBeUndefined();
  });

  it('同文的两条提问按时刻区分，不会张冠李戴', () => {
    const rows = [user('u2', '继续', 2000), reply('a2', '第二轮')];
    expect(historyMessageFor(rows, history, 'u2', 'user')?.anchor.seq).toBe(55);
    expect(historyMessageFor(rows, history, 'a2', 'assistant')?.anchor.seq).toBe(74);
  });

  it('没有时刻或时刻对不上正文时仍按整份对齐判，条数不一致就拒绝', () => {
    const rows = [user('u2', '继续'), reply('a2', '第二轮')];
    expect(historyMessageFor(rows, history, 'u2', 'user')).toBeUndefined();
    const edited = [user('u2', '改过的正文', 2000), reply('a2', '第二轮')];
    expect(historyMessageFor(edited, history, 'u2', 'user')).toBeUndefined();
  });
});

describe('历史读取复用', () => {
  it('同一份转录只读一次；转录换了、或读取失败后再读', async () => {
    const call = vi.fn(async () => history);
    const ref = { workspaceId: 'w', sessionId: 's' };
    const rows = [user('u1', '继续', 1000)];
    await Promise.all([readHistoryFor(call, ref, rows), readHistoryFor(call, ref, rows)]);
    expect(call).toHaveBeenCalledTimes(1);
    await readHistoryFor(call, ref, [...rows]);
    expect(call).toHaveBeenCalledTimes(2);
    const failing = vi.fn(async () => {
      throw new Error('宿主不可用');
    });
    const other = [user('u9', '另一份', 9)];
    await expect(readHistoryFor(failing, ref, other)).rejects.toThrow();
    await expect(readHistoryFor(failing, ref, other)).rejects.toThrow();
    expect(failing).toHaveBeenCalledTimes(2);
  });
});
