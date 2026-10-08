/**
 * **一帧属于哪一轮，由帧自己说了算。**
 *
 * 用户实测原话：「发起新的对话，新的轮次里会展示之前没有完成的任务、subagent 等，
 * 这是不对的，每个轮次是不一样的」。
 *
 * 实测到的帧序（`topos-team-lifecycle/proposal.md` §A2）是这样的：
 *
 * ```
 * frame:run.finished@seq13@r1
 * status:idle                    ← 界面已经落回空闲
 * frame:member.status@seq14@r1   ← 带的是**已经结束那次运行**的标识
 * frame:member.report@seq15@r1
 * ```
 *
 * 这三帧必然在 `idle` 之后到（成员比团长活得久，`settleMembers` 之后更晚），
 * 而客户端把它们一律 `push` 到转录末尾——于是 `groupTurns` 按位置分块时，
 * 上一轮派出去的那队人整块落进了**新的那一块**。
 *
 * 判据落在用户看得到的那一层：**哪一块里有什么**。不测标志位。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { emptyLive, reduceLive, type LiveState } from '@/app/composition/live-state.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { REPLAY_NOTICE_CODES, type ServerFrame } from '@topos/core/protocol';
import { WORK_DELTA_EVENT } from '@topos/plugin-work/wire';

afterEach(cleanup);

const SESSION = 's1';

function frame(runId: string, seq: number, event: object): ServerFrame {
  return { v: 2, runId, seq, ts: seq, kind: 'event', event } as never;
}

/** 走真实那条路：帧进 reducer——用户那一句也是一帧（见下面的 `saidBy`）。 */
function feed(state: LiveState, frames: readonly ServerFrame[]): LiveState {
  return frames.reduce(
    (acc, item) =>
      reduceLive(acc, {
        type: 'envelope',
        envelope: { type: 'frame', sessionId: SESSION, frame: item },
      }),
    state,
  );
}

/**
 * 用户说的那一句。
 *
 * **走帧，不走本地乐观动作**：提交那一下不再往对话流里画（`live-state.ts` 的
 * `rememberUserPreview`），用户气泡的唯一来源是宿主发过来的这一帧。
 *
 * `runId` 每次都不同，与产线一致（`session-frames.ts` 的 `userTurnRunId`）：它若与某次
 * 真实运行同名，那次运行真正的第 1 号帧会被当成重复直接丢掉。
 */
let userTurns = 0;
function saidBy(state: LiveState, text: string): LiveState {
  userTurns += 1;
  return feed(state, [
    {
      v: 2,
      runId: `user-${String(userTurns)}`,
      seq: 1,
      ts: userTurns,
      kind: 'event',
      event: { type: 'notice', level: 'info', code: REPLAY_NOTICE_CODES.user, message: text },
    } as unknown as ServerFrame,
  ]);
}

function transcriptOf(state: LiveState): TranscriptState {
  const transcript = state.transcripts[SESSION];
  if (transcript === undefined) {
    throw new Error('这条会话没有转录');
  }
  return transcript;
}

/** 第 n 个助手块（从 0 数）。**轮次归属就是"落在哪一块里"**。 */
function turnAt(index: number): Element | undefined {
  return [...document.querySelectorAll('article[data-role="assistant"]')][index];
}

/** 已完成轮次的过程默认收起；归属断言先从该轮顶部摘要进入。 */
function revealProcess(turn: Element | undefined): void {
  const summary = turn?.querySelector('[data-turn-process-summary]');
  if (summary !== null && summary !== undefined) {
    fireEvent.click(summary);
  }
}

const MEMBER = { member: '撰稿', workItemId: 'w1', expert: 'writer' };

describe('上一轮的迟到帧', () => {
  it('派出去的那队人落回它自己那一块，不落进新一轮', () => {
    let live = feed(emptyLive(), [
      frame('r1', 1, { type: 'message.delta', channel: 'answer', text: '这就派人去查' }),
    ]);
    live = saidBy(live, '再帮我看一件事');
    live = feed(live, [
      frame('r2', 1, { type: 'message.delta', channel: 'answer', text: '好' }),
      // 上一轮派出去的人还在跑：这三帧带的是**已经结束那次运行**的标识。
      frame('r1', 2, { type: 'member.started', ...MEMBER, task: '查资料' }),
      frame('r1', 3, { type: 'member.report', ...MEMBER, status: 'completed', summary: '查完了' }),
    ]);

    render(<TranscriptPane transcript={transcriptOf(live)} session={undefined} />);
    revealProcess(turnAt(0));

    expect(turnAt(0)?.querySelector('[data-member-name="撰稿"]')).not.toBeNull();
    expect(turnAt(1)?.querySelector('[data-member-name="撰稿"]')).toBeNull();
  });

  it('上一轮的人新建的工作项，归上一轮的清单，不在新一轮里冒出来', () => {
    let live = feed(emptyLive(), [
      frame('r1', 1, {
        type: WORK_DELTA_EVENT,
        added: [{ id: 'w1', title: '查资料', status: 'in_progress' }],
      }),
    ]);
    live = saidBy(live, '再帮我看一件事');
    live = feed(live, [
      frame('r2', 1, { type: 'message.delta', channel: 'answer', text: '好' }),
      frame('r1', 2, {
        type: WORK_DELTA_EVENT,
        added: [{ id: 'w2', title: '核对引文', status: 'pending' }],
      }),
    ]);

    render(<TranscriptPane transcript={transcriptOf(live)} session={undefined} />);
    revealProcess(turnAt(0));

    expect(turnAt(0)?.querySelector('[data-task="task-w2"]')).not.toBeNull();
    expect(turnAt(1)?.querySelector('[data-task="task-w2"]')).toBeNull();
  });

  it('新一轮建的行照旧留在新一轮——归位不是"一律往回塞"', () => {
    let live = feed(emptyLive(), [
      frame('r1', 1, { type: 'message.delta', channel: 'answer', text: '这就派人去查' }),
    ]);
    live = saidBy(live, '再帮我看一件事');
    live = feed(live, [
      frame('r2', 1, { type: 'member.started', ...MEMBER, task: '换个角度再查' }),
      frame('r1', 4, { type: 'member.status', member: '校对', workItemId: 'w0', status: 'failed' }),
    ]);

    render(<TranscriptPane transcript={transcriptOf(live)} session={undefined} />);

    expect(turnAt(1)?.querySelector('[data-member-name="撰稿"]')).not.toBeNull();
  });

  it('不清空去重集：新一轮续传重发的帧不许再画一遍', () => {
    const answer = frame('r2', 1, { type: 'message.delta', channel: 'answer', text: '好' });
    let live = feed(emptyLive(), [
      frame('r1', 1, { type: 'message.delta', channel: 'answer', text: '这就派人去查' }),
    ]);
    live = saidBy(live, '再帮我看一件事');
    live = feed(live, [
      answer,
      frame('r1', 4, { type: 'member.status', ...MEMBER, status: 'completed' }),
      // 断线续传：服务端把这一轮已发过的帧再送一遍。
      answer,
    ]);

    const said = transcriptOf(live)
      .rows.filter((row) => row.kind === 'text' && row.role === 'assistant')
      .map((row) => row.text);
    expect(said).toEqual(['这就派人去查', '好']);
  });
});

/**
 * 用户可以在上一轮还没说完时就发下一句：那一句当场入队（相位是 `running`），排队条上
 * 立刻看得见；真轮到它执行时宿主发一帧过来，那一行才落进对话流。此后上一轮的每一条
 * 增量都到得比那一行晚——文本该拼进哪一段，同样只能由帧自带的运行标识回答。
 */
describe('用户抢在上一轮说完之前发了下一句', () => {
  it('上一轮剩下的话仍拼进它那一段，不碎成一行一行', () => {
    let live = feed(emptyLive(), [
      frame('r1', 1, { type: 'message.delta', channel: 'answer', text: '第一段开头' }),
    ]);
    live = saidBy(live, '再问一句');
    live = feed(live, [
      frame('r1', 2, { type: 'message.delta', channel: 'answer', text: '，接着说' }),
      frame('r1', 3, { type: 'message.delta', channel: 'answer', text: '，说完了' }),
    ]);

    const said = transcriptOf(live)
      .rows.filter((row) => row.kind === 'text' && row.role === 'assistant')
      .map((row) => row.text);
    expect(said).toEqual(['第一段开头，接着说，说完了']);
  });

  it('上一轮的收尾帧不定稿新一轮正在写的那一段', () => {
    let live = feed(emptyLive(), [
      frame('r1', 1, { type: 'message.delta', channel: 'answer', text: '上一段' }),
    ]);
    live = saidBy(live, '再问一句');
    live = feed(live, [
      frame('r2', 1, { type: 'message.delta', channel: 'answer', text: '新的一段' }),
      frame('r1', 2, { type: 'message.end', channel: 'answer' }),
      frame('r2', 2, { type: 'message.delta', channel: 'answer', text: '还没说完' }),
    ]);

    const said = transcriptOf(live)
      .rows.filter((row) => row.kind === 'text' && row.role === 'assistant')
      .map((row) => row.text);
    expect(said).toEqual(['上一段', '新的一段还没说完']);
  });
});

describe('工作项的基线帧', () => {
  const item = (patch: Record<string, unknown> = {}) => ({
    id: 'w-old',
    title: '上一条会话没做完的事',
    status: 'in_progress',
    scope: 'workspace',
    ...patch,
  });

  it('只对齐手里已有的行，不为没见过的项建行', () => {
    // 全新会话的第一轮：树上早就有跨会话的项，那是**状态**，不是这一轮发生的事。
    const live = feed(emptyLive(), [
      frame('r1', 1, { type: 'message.delta', channel: 'answer', text: '开工' }),
      frame('r1', 2, { type: WORK_DELTA_EVENT, reset: true, added: [item()] }),
    ]);

    render(<TranscriptPane transcript={transcriptOf(live)} session={undefined} />);

    expect(document.querySelector('[data-task="task-w-old"]')).toBeNull();
  });

  it('这一轮真的建出来的项照旧上屏——基线不建行不等于任务列表消失', () => {
    const live = feed(emptyLive(), [
      frame('r1', 1, { type: WORK_DELTA_EVENT, reset: true, added: [item()] }),
      frame('r1', 2, {
        type: WORK_DELTA_EVENT,
        added: [{ id: 'w-new', title: '这一轮的活', status: 'pending' }],
      }),
    ]);

    render(<TranscriptPane transcript={transcriptOf(live)} session={undefined} />);
    revealProcess(turnAt(0));

    expect(document.querySelector('[data-task="task-w-new"]')).not.toBeNull();
  });
});
