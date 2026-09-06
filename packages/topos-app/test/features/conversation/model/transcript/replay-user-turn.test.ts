/**
 * **历史里用户说的那句话，必须画成用户那一轮。**
 *
 * ## 根因
 *
 * 协议里没有"用户消息"这种事件——那个方向的东西不由 agent 发出。界面上的用户气泡
 * 一直是 app **本地**追加的（`appendLocalUser`），从不来自帧。于是重启之后本地那份
 * 没了，只能靠会话日志的投影补回来，而投影只能把它降级成一条带码的 `notice`。
 *
 * 偏偏 `AppTranscript` 只画 `text` 与 `tool` 两种行：notice 行**根本不渲染**。
 * 结果是一段恢复出来的历史里只有助手在自言自语，用户问了什么全不见了。
 *
 * ## 判据
 *
 * 认的是 `REPLAY_NOTICE_CODES.user`（协议层常量），不是文案。按文案认的话，
 * 改一次措辞用户的话就会从界面上整段消失，且没有任何报错。
 */
import { REPLAY_NOTICE_CODES } from '@topos/core/protocol';
import { describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';

function noticeFrame(seq: number, code: string, message: string): never {
  return {
    kind: 'event',
    runId: 'replay-s1',
    seq,
    event: { type: 'notice', level: 'info', code, message },
  } as never;
}

describe('回放里的用户消息', () => {
  it('画成用户那一轮，带着当初那句话', () => {
    const state = applyFrame(
      emptyTranscript(),
      noticeFrame(1, REPLAY_NOTICE_CODES.user, '昨天说的那件事'),
    );

    const row = state.rows.at(-1);
    expect(row?.role).toBe('user');
    expect(row?.text).toBe('昨天说的那件事');
    // 只画 text 与 tool 两种行，画成 notice 等于这句话在界面上不存在。
    expect(row?.kind).toBe('text');
  });

  it('别的提示不冒充用户——收尾那条警告说的是重放本身', () => {
    const state = applyFrame(
      emptyTranscript(),
      noticeFrame(1, REPLAY_NOTICE_CODES.outcomeUnknown, '会话日志不记录运行结局'),
    );

    expect(state.rows.at(-1)?.role).toBeUndefined();
  });

  it('用户那一轮是**定稿的**：后面的助手文本不许拼到它后面', () => {
    let state = applyFrame(
      emptyTranscript(),
      noticeFrame(1, REPLAY_NOTICE_CODES.user, '昨天说的那件事'),
    );
    state = applyFrame(state, {
      kind: 'event',
      runId: 'replay-s1',
      seq: 2,
      event: { type: 'message.delta', channel: 'answer', text: '我记得' },
    } as never);

    expect(state.rows).toHaveLength(2);
    expect(state.rows[0]?.text).toBe('昨天说的那件事');
    expect(state.rows[1]?.role).not.toBe('user');
  });
});
