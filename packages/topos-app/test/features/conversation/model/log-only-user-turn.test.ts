/**
 * **一条没人在这个客户端里打过字的会话，它的转录里必须有那句发起的提示词。**
 *
 * ## 这份用例守的是界面这一侧的哪一半
 *
 * 界面上的用户气泡有两个来源：用户此刻打字时本地乐观追加的那一行（`local-user`），
 * 以及**会话日志投影回来的那一行**。后台作业跑起来的会话没有人打字，落在后一条上；
 * 一条被另一个窗口打开、或应用重开之后再打开的会话同样如此。
 *
 * 用户报的现象是这类会话的转录**第一条就是助手的回复**，而侧栏那一行写着「新建任务」。
 * 这份用例把界面这一侧钉死：**只喂日志投影出来的帧、一点本地状态都不给**，
 * 转录里必须出现那条用户气泡，侧栏标题必须是那句话。
 *
 * ## 它与 `replay-user-turn.test.ts` 不是同一件事
 *
 * 那一份手工造一条 `notice` 帧，守的是"认得出这个码"。这一份从**会话事件**出发，
 * 走 `replayEvents` → 服务端日志本 → `applyFrame` 整条链——链上任一环改了形状
 * （core 换个码、换个字段名，或界面这边挪走那一支）它都会红，而那三处各自都不会报错。
 *
 * ## 判据不落在文案上
 *
 * 断的是**有没有一行 `role === 'user'`、它的正文是不是喂进去的那一句**，
 * 以及标题函数交出来的是不是同一句——不断任何界面自己写的措辞。
 */
import { replayEvents } from '@topos/core';
import { createServerJournal } from '@topos/core/protocol';
import { describe, expect, it } from 'vitest';

import { UNTITLED_SESSION, sessionTitleOf } from '@/features/conversation/model/session-title.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';

const SESSION_ID = 'auto-task-20260824T000419-397d';
const PROMPT = '告诉我几点了';

/**
 * 逐条照抄一条**真的由后台作业跑起来的**会话留下的事件流。
 *
 * 形状取自盘上那份 `events-00000.jsonl`：调度器提交的那一句进 `user.message`，
 * 与用户自己在对话框里发的那一句走的是同一条路（`run-driver.ts` 的
 * `input: [{ type: 'user.message', text }]`）。
 */
const SESSION_EVENTS: readonly Record<string, unknown>[] = [
  { type: 'session.started', sessionId: SESSION_ID },
  { type: 'system.prompt', text: '（系统提示词，略）' },
  { type: 'session.notice', level: 'info', message: '轮次 0 开始' },
  { type: 'user.message', text: PROMPT },
  {
    type: 'assistant.message',
    text: '',
    toolCalls: [{ callId: 'c1', name: 'Bash', arguments: '{"command":"date"}' }],
  },
  { type: 'tool.result', callId: 'c1', name: 'Bash', text: 'Sun Aug 24', isError: false },
  { type: 'assistant.message', text: '老板，现在是下午五点。', toolCalls: [] },
  { type: 'session.notice', level: 'info', message: '轮次 0 结束' },
  { type: 'run.settled', outcome: 'ok' },
];

/** 日志 → 帧 → 转录。**中途一点本地状态都不加**，这正是这份用例的全部要点。 */
function transcriptFromLog(events: readonly Record<string, unknown>[]): TranscriptState {
  const records = events.map((value, index) => ({ seq: index + 1, value })) as never;
  const journal = createServerJournal({ runId: `replay-${SESSION_ID}` });
  let state = emptyTranscript();
  for (const event of replayEvents(records)) {
    state = applyFrame(state, journal.event(event) as never);
  }
  return state;
}

describe('只有日志、没有本地乐观状态的一条会话', () => {
  it('转录里有那条用户气泡，正文是发起这次运行的提示词', () => {
    const state = transcriptFromLog(SESSION_EVENTS);

    const users = state.rows.filter((row) => row.role === 'user');
    expect(users).toHaveLength(1);
    expect(users[0]?.text).toBe(PROMPT);
  });

  /**
   * **用户气泡排在助手那段之前。** 只断"有一行"是不够的：把它插到末尾，屏幕上仍然是
   * "先看到回答、再看到问题"，而那正是用户报的现象的另一半。
   */
  it('它排在助手那段回复之前', () => {
    const state = transcriptFromLog(SESSION_EVENTS);

    const userAt = state.rows.findIndex((row) => row.role === 'user');
    const answerAt = state.rows.findIndex(
      (row) => row.kind === 'text' && row.role !== 'user' && (row.text ?? '') !== '',
    );
    expect(userAt).toBeGreaterThanOrEqual(0);
    expect(answerAt).toBeGreaterThan(userAt);
  });

  /**
   * 侧栏那一行的标题**跟着同一条用户气泡走**。
   *
   * 用户截图里它写着占位那一句，也就是这条会话在列表里与任何一条空会话长得一样——
   * 一屏后台作业跑出来的会话全叫同一个名字，谁也分不出哪条是哪个任务。
   * 这一格与上面那条气泡是**同一个根因的两个症状**，因此钉在同一份用例里。
   */
  it('侧栏标题就是那句话，不是占位', () => {
    const state = transcriptFromLog(SESSION_EVENTS);

    const title = sessionTitleOf({ sessionId: SESSION_ID, preview: '' }, state);
    expect(title).toBe(PROMPT);
    expect(title).not.toBe(UNTITLED_SESSION);
  });

  /**
   * **没有那条 `user.message` 时不许凭空造一条。** 少了这一条，上面三条用例可以被
   * 一句"末尾永远补一行用户气泡"骗过去，而那正是"投影不得凭空拼接"禁的事。
   */
  it('日志里本来就没有用户消息时，一条用户气泡都不该有', () => {
    const state = transcriptFromLog(SESSION_EVENTS.filter((one) => one.type !== 'user.message'));

    expect(state.rows.filter((row) => row.role === 'user')).toHaveLength(0);
    expect(sessionTitleOf({ sessionId: SESSION_ID, preview: '' }, state)).toBe(UNTITLED_SESSION);
  });
});
