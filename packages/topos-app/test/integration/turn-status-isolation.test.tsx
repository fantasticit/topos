/**
 * **会话相位只描述此刻那一次运行，不描述屏幕上每一块。**
 *
 * 用户实测原话：「下一轮对话的状态，会影响之前轮次的状态，比如「思考中」，前面
 * 历史会话都渲染了一个「思考中」」。
 *
 * 与 `turn-isolation.test.tsx` **不是同一条**：那一条修的是「新轮次看见旧轮次的
 * 事件」（帧归属由帧自带的 `runId` 决定）。这一条方向相反——事件都在自己那一块里，
 * 是**状态**（会话相位）被同一份发给了每一块。
 *
 * 判据落在用户看得到的那一层：**哪一块挂着"进行中"的标记**。不测标志位，也不测
 * 那几个字（`topos/no-presentation-assertion` 机检着这条，而文案本来就该能改）。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { emptyLive, reduceLive, type LiveState } from '@/app/composition/live-state.js';
import { type UiSession } from '@/features/conversation/model/session.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { REPLAY_NOTICE_CODES, type ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

const SESSION = 's1';

function frame(runId: string, seq: number, event: Record<string, unknown>): ServerFrame {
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
 * 用户说的那一句。**走帧，不走本地乐观动作**——提交那一下不再往对话流里画
 * （`live-state.ts` 的 `rememberUserPreview`），用户气泡的唯一来源是宿主这一帧。
 */
let userTurns = 0;
function saidBy(state: LiveState, text: string): LiveState {
  userTurns += 1;
  return feed(state, [
    frame(`user-${String(userTurns)}`, 1, {
      type: 'notice',
      level: 'info',
      code: REPLAY_NOTICE_CODES.user,
      message: text,
    }),
  ]);
}

function transcriptOf(state: LiveState): TranscriptState {
  const transcript = state.transcripts[SESSION];
  if (transcript === undefined) {
    throw new Error('这条会话没有转录');
  }
  return transcript;
}

function session(phase: UiSession['phase']): UiSession {
  return { sessionId: SESSION, workspaceId: 'w1', phase, pendingRequests: [] };
}

/**
 * 每一块助手回答挂着的状态标记，按屏幕上从上到下的顺序。
 *
 * 读的是段根上那个**闭集值**（`data-turn-state`），不是相位：屏幕上摆不摆状态胶囊、摆
 * 什么字、什么色，四处读的都是它，因此它也是"这一块此刻算不算在跑"唯一说得准的地方。
 * 已经翻篇的那一块是 `settled`——**它不渲染胶囊，但段根上这个值仍在**，于是"收场了"
 * 与"这一屏压根没有状态渲染"分得开。
 */
function turnStatuses(): readonly (string | null)[] {
  return [...document.querySelectorAll('article[data-role="assistant"]')].map((turn) =>
    turn.getAttribute('data-turn-state'),
  );
}

/** 答完一整轮：说一段话、段落收尾。 */
function answered(state: LiveState, runId: string, text: string): LiveState {
  return feed(state, [
    frame(runId, 1, { type: 'message.delta', channel: 'answer', text }),
    frame(runId, 2, { type: 'message.end', channel: 'answer' }),
  ]);
}

describe('会话相位只属于正在进行的那一轮', () => {
  it('这一轮在跑，之前每一轮都不跟着挂上"进行中"', () => {
    let live = answered(emptyLive(), 'r1', '第一轮答完了');
    live = saidBy(live, '再问一句');
    live = feed(live, [
      frame('r2', 1, { type: 'message.delta', channel: 'answer', text: '这就查' }),
    ]);

    render(<TranscriptPane transcript={transcriptOf(live)} session={session('running')} />);

    // 头一块已经翻篇（`idle`），只有最后那一块跟着会话在跑。
    expect(turnStatuses()).toEqual(['settled', 'thinking']);
  });

  it('用户追问后新一轮还一帧没到，上一轮也不许被当成在跑', () => {
    // 用户那一句已经落进对话流（宿主在开跑那一刻发的帧），而新运行的第一帧要等
    // 模型回话——这段空窗期正是用户实测看到"历史块全在思考中"的时候。
    let live = answered(emptyLive(), 'r1', '第一轮答完了');
    live = saidBy(live, '再问一句');

    render(<TranscriptPane transcript={transcriptOf(live)} session={session('running')} />);

    expect(turnStatuses()).toEqual(['settled']);
  });

  it('要人回答时也只有当前那一轮说自己在等——历史块不跟着变', () => {
    let live = answered(emptyLive(), 'r1', '第一轮答完了');
    live = saidBy(live, '再问一句');
    live = feed(live, [
      frame('r2', 1, { type: 'message.delta', channel: 'answer', text: '有件事要问你' }),
    ]);

    render(<TranscriptPane transcript={transcriptOf(live)} session={session('needs-input')} />);

    expect(turnStatuses()).toEqual(['settled', 'needs-input']);
  });
});
