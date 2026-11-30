import { describe, expect, it } from 'vitest';
import { replayEvents, type SessionEvent } from '@topos/core';
import {
  createServerJournal,
  REPLAY_NOTICE_CODES,
  wireFrameOf,
  type ServerFrame,
} from '@topos/core/protocol';
import { emptyLive, reduceLive, type LiveState } from '@/app/composition/live-state.js';

const USAGE = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 1,
  wallMs: 0,
};
const SESSION = 'lifecycle';
const HISTORY: readonly SessionEvent[] = [
  { type: 'run.model', runId: 'r1', model: 'fixture' },
  { type: 'user.message', text: 'prompt' },
  { type: 'assistant.message', text: 'answer' },
  { type: 'run.settled', runId: 'r1', status: 'ok', steps: 1, usage: USAGE },
];

function history(events: readonly SessionEvent[] = HISTORY) {
  const journal = createServerJournal({ runId: 'replay-lifecycle' });
  return replayEvents(
    events.map((value, index) => ({ seq: index + 1, value })),
    { preserveRunScope: true },
  ).map((event) => journal.event(event));
}

function live() {
  const journal = createServerJournal({ runId: 'r1' });
  return [
    createServerJournal({ runId: 'user-r1' }).event({
      type: 'notice',
      level: 'info',
      code: REPLAY_NOTICE_CODES.user,
      message: 'prompt',
    }),
    journal.event({ type: 'run.started', runId: 'r1', sessionId: SESSION }),
    journal.event({ type: 'message.delta', channel: 'answer', text: 'answer' }),
    journal.event({ type: 'message.end', channel: 'answer' }),
    journal.event({ type: 'run.finished', status: 'ok', usage: USAGE }),
  ];
}

function receive(
  state: LiveState,
  frames: readonly ServerFrame[],
  replay = false,
  sessionId = SESSION,
) {
  return reduceLive(state, {
    type: 'envelope',
    envelope: { type: 'frames', sessionId, frames: frames.map(wireFrameOf), replay },
  });
}

function texts(state: LiveState, sessionId = SESSION) {
  return state.transcripts[sessionId]?.rows
    .filter((row) => row.kind === 'text')
    .map((row) => [row.role, row.text]);
}

function reconnect(state: LiveState) {
  return reduceLive(reduceLive(state, { type: 'connected', connected: false }), {
    type: 'connected',
    connected: true,
  });
}

describe('会话历史快照重建', () => {
  it('后台重启后替换保留的实时转录，而非追加第二份正文', () => {
    const state = receive(reconnect(receive(emptyLive(), live())), history(), true);
    expect(texts(state)).toEqual([
      ['user', 'prompt'],
      ['assistant', 'answer'],
    ]);
  });

  it('历史增长后，旧回放终态的序号不能吞掉下一轮用户消息', () => {
    const events: readonly SessionEvent[] = [
      ...HISTORY,
      { type: 'run.model', runId: 'r2', model: 'fixture' },
      { type: 'user.message', text: 'prompt2' },
      { type: 'assistant.message', text: 'answer2' },
      { type: 'run.settled', runId: 'r2', status: 'ok', steps: 1, usage: USAGE },
    ];
    const state = receive(reconnect(receive(emptyLive(), history(), true)), history(events), true);
    expect(texts(state)).toEqual([
      ['user', 'prompt'],
      ['assistant', 'answer'],
      ['user', 'prompt2'],
      ['assistant', 'answer2'],
    ]);
  });

  it('同后台重复补发与重复完整快照均保持幂等', () => {
    const frames = live();
    const state = receive(reconnect(receive(emptyLive(), frames)), frames);
    expect(texts(state)).toEqual([
      ['user', 'prompt'],
      ['assistant', 'answer'],
    ]);
    const cold = receive(receive(emptyLive(), history(), true), history(), true);
    expect(texts(cold)).toEqual(texts(state));
  });

  it('历史前缀重建后仍接上内存后缀，并保留其他会话', () => {
    const next = createServerJournal({ runId: 'r2' });
    const suffix = [
      next.event({ type: 'message.delta', channel: 'answer', text: 'suffix' }),
      next.event({ type: 'message.end', channel: 'answer' }),
    ];
    let state = receive(emptyLive(), live(), false, 'other');
    state = receive(state, live());
    state = receive(state, history(), true);
    state = receive(state, suffix);
    expect(texts(state)).toEqual([
      ['user', 'prompt'],
      ['assistant', 'answer'],
      ['assistant', 'suffix'],
    ]);
    expect(texts(state, 'other')).toEqual([
      ['user', 'prompt'],
      ['assistant', 'answer'],
    ]);
  });

  it('快照重建也重置该会话的派生台账和旧恢复门禁', () => {
    let state = receive(emptyLive(), live());
    state = { ...state, materializationPendingSessions: new Set([SESSION, 'other']) };
    state = receive(state, history(), true);
    expect(state.runs[SESSION]?.map((run) => run.runId)).toEqual(['replay-lifecycle']);
    expect(state.materializationPendingSessions).toEqual(new Set(['other']));
  });
});
