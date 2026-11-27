import { describe, expect, it, vi } from 'vitest';
import {
  historyMessageFor,
  commitHistory,
  type HistoryRead,
} from '@/features/conversation/model/history-actions.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
const row = (id: string, role: 'user' | 'assistant', text: string): GuiRow => ({
  id,
  role,
  text,
  kind: 'text',
  seq: 1,
  frozen: true,
});
const rows = [
  row('u1', 'user', '相同提问'),
  row('a1', 'assistant', '第一轮'),
  row('u2', 'user', '相同提问'),
  row('a2', 'assistant', '第二轮'),
];
const history: HistoryRead = {
  historyRevision: 99,
  messages: [
    {
      role: 'user',
      text: '相同提问',
      anchor: { seq: 11, messageId: 'log-11', historyRevision: 99 },
    },
    {
      role: 'assistant',
      text: '第一轮',
      anchor: { seq: 15, messageId: 'log-15', historyRevision: 99 },
    },
    {
      role: 'user',
      text: '相同提问',
      anchor: { seq: 55, messageId: 'log-55', historyRevision: 99 },
    },
    {
      role: 'assistant',
      text: '第二轮',
      anchor: { seq: 74, messageId: 'log-74', historyRevision: 99 },
    },
  ],
};
describe('消息历史锚点接线', () => {
  it('重复文本仍按完整投影对应各自权威锚点，不使用帧序号', () => {
    expect(historyMessageFor(rows, history, 'u2', 'user')?.anchor.seq).toBe(55);
    expect(historyMessageFor(rows, history, 'a2', 'assistant')?.anchor.seq).toBe(74);
    expect(historyMessageFor(rows, history, 'a1', 'assistant')?.anchor.seq).toBe(15);
  });
  it('展示或权威历史发生增删时拒绝猜测目标', () => {
    expect(historyMessageFor(rows.slice(2), history, 'u2', 'user')).toBeUndefined();
    expect(
      historyMessageFor([row('u1', 'user', '已修改'), ...rows.slice(1)], history, 'u2', 'user'),
    ).toBeUndefined();
  });
  it('提交带预览版本和同一请求身份，不夹带输入重发', async () => {
    const call = vi.fn(async () => ({ status: 'committed' }));
    const preview = {
      previewId: 'p',
      historyRevision: 99,
      removedSeqs: [55],
      filesCapability: 'unavailable',
    };
    await commitHistory(call, { workspaceId: 'w', sessionId: 's' }, preview, 'request', '新输入');
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith('task.history.commit', {
      workspaceId: 'w',
      sessionId: 's',
      previewId: 'p',
      requestId: 'request',
      expectedRevision: 99,
      replacementText: '新输入',
    });
  });
});

it('其他发言者的行与所属运行不会被当作主任务回答删除', () => {
  const foreign = { ...rows[3]!, id: 'foreign', runId: 'other-run', speaker: '其他发言者' };
  const inherited = { ...rows[3]!, id: 'foreign-process', runId: 'other-run' };
  expect(
    historyMessageFor([...rows, foreign, inherited], history, 'foreign', 'assistant'),
  ).toBeUndefined();
  expect(
    historyMessageFor([...rows, foreign, inherited], history, 'foreign-process', 'assistant'),
  ).toBeUndefined();
  expect(historyMessageFor(rows, history, 'u1', 'assistant')).toBeUndefined();
});
it('同一轮后续正文命中仍定位到该轮回答，而不是前一条提问', async () => {
  const { historyRowForAnchor } = await import('@/features/conversation/model/history-actions.js');
  const anchor = { seq: 79, messageId: 'log-79', historyRevision: 99 };
  const full = {
    ...history,
    messages: [...history.messages, { role: 'assistant', text: '补充正文', anchor }],
  };
  expect(historyRowForAnchor(rows, full, anchor)).toBe('a2');
});
