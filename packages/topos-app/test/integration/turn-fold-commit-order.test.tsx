/**
 * **状态信封先于用户那一帧提交时，上一轮不许被展开。**
 *
 * 宿主发出的顺序是「用户那一帧 → `status:running`」，但两者在客户端的优先级不同：帧走
 * `startTransition`（`envelope-priority.ts`），状态同步落地。于是 React 先提交的是
 * **相位已是 `running`、用户气泡还没进转录**的那一版——按位置判定的话，已收齐的上一轮
 * 此刻仍是最后一块，整段展开，下一次提交再收回去。用户实测：「新消息来了，会先展开又
 * 立刻收齐，造成视觉闪烁」。
 *
 * 这里走真实的 reducer 与真实的派发优先级，逐次提交记录用户看得到什么。
 */
import { act, cleanup, render } from '@testing-library/react';
import { useLayoutEffect, useReducer, type ActionDispatch } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { dispatchEnvelope } from '@/app/bootstrap/envelope-priority.js';
import {
  emptyLive,
  reduceLive,
  type LiveAction,
  type LiveState,
} from '@/app/composition/live-state.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { REPLAY_NOTICE_CODES, type ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

const SESSION = 's1';

function frame(runId: string, seq: number, event: object): ServerFrame {
  return { v: 2, runId, seq, ts: seq, kind: 'event', event } as never;
}

const USER_FRAME = frame('user-2', 1, {
  type: 'notice',
  level: 'info',
  code: REPLAY_NOTICE_CODES.user,
  message: '下一句',
});

/** 上一轮已经成功收场：一次工具调用、一段答复、一个结算帧。 */
function finishedTurn(): LiveState {
  const base: LiveState = {
    ...emptyLive(),
    sessions: [{ sessionId: SESSION, workspaceId: 'w1', phase: 'idle', pendingRequests: [] }],
  };
  const frames = [
    frame('r1', 1, { type: 'tool.started', callId: 'c1', name: 'Read' }),
    frame('r1', 2, { type: 'tool.finished', callId: 'c1', name: 'Read', status: 'completed' }),
    frame('r1', 3, { type: 'message.delta', text: '答复', channel: 'answer' }),
    frame('r1', 4, { type: 'message.end', channel: 'answer' }),
    frame('r1', 5, { type: 'run.finished', status: 'ok', usage: { wallMs: 1_000 } }),
  ];
  return frames.reduce(
    (state, item) =>
      reduceLive(state, {
        type: 'envelope',
        envelope: { type: 'frame', sessionId: SESSION, frame: item },
      }),
    base,
  );
}

function Harness(props: {
  initial: LiveState;
  onDispatch: (dispatch: ActionDispatch<[LiveAction]>) => void;
  onCommit: () => void;
}) {
  const [state, dispatch] = useReducer(reduceLive, props.initial);
  props.onDispatch(dispatch);
  useLayoutEffect(() => {
    props.onCommit();
  });
  return (
    <TranscriptPane
      transcript={state.transcripts[SESSION] ?? { lastSeq: 0, seen: new Set(), rows: [] }}
      session={state.sessions[0]}
    />
  );
}

describe('发送新消息的那一刻', () => {
  it('上一轮的过程在每一次提交里都保持收起，新一轮按实时路径显示', async () => {
    const commits: { users: number; summary: boolean; toolRows: number }[] = [];
    let dispatch: ActionDispatch<[LiveAction]> = () => undefined;
    render(
      <Harness
        initial={finishedTurn()}
        onDispatch={(next) => {
          dispatch = next;
        }}
        onCommit={() => {
          const first = document.querySelector('article[data-role="assistant"]');
          if (first === null) {
            throw new Error('上一轮不在屏幕上');
          }
          commits.push({
            users: document.querySelectorAll('[data-role="user"]').length,
            summary: first.querySelector('[data-turn-process-summary]') !== null,
            toolRows: first.querySelectorAll('[data-row="tool"]').length,
          });
        }}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      dispatchEnvelope({ type: 'frame', sessionId: SESSION, frame: USER_FRAME }, dispatch);
      dispatchEnvelope({ type: 'status', sessionId: SESSION, phase: 'running' }, dispatch);
    });

    // 起点确实是收齐的，且确实出现过「相位已切、用户那一句未到」，否则这条用例证明不了任何事。
    expect(commits[0]).toEqual({ users: 0, summary: true, toolRows: 0 });
    expect(commits.filter((commit) => commit.users === 0).length).toBeGreaterThanOrEqual(2);
    expect(commits.at(-1)?.users).toBe(1);
    expect(commits.filter((commit) => !commit.summary || commit.toolRows > 0)).toEqual([]);

    await act(async () => {
      await Promise.resolve();
      dispatchEnvelope(
        {
          type: 'frame',
          sessionId: SESSION,
          frame: frame('r2', 1, { type: 'tool.started', callId: 'c2', name: 'Read' }),
        },
        dispatch,
      );
    });

    const turns = document.querySelectorAll('article[data-role="assistant"]');
    expect(turns).toHaveLength(2);
    expect(turns[1]?.querySelector('[data-turn-process-summary]')).toBeNull();
    expect(turns[1]?.querySelector('[data-row="tool"]')).not.toBeNull();
  });
});
