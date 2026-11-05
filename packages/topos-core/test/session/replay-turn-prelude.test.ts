import { runScopedReplayFrameOf } from '@/protocol/agent-events-presentation';

import { expect, it } from 'vitest';

import { replayEvents } from '@/session/replay';
import type { SessionEvent } from '@/session/types';
import type { StoredRecord } from '@/store/types';
import { REPLAY_NOTICE_CODES } from '@/protocol/events';

function records(
  values: readonly Record<string, unknown>[],
): readonly StoredRecord<SessionEvent>[] {
  return values.map((value, index) => ({
    seq: index + 1,
    value: value as unknown as SessionEvent,
  }));
}

function card(runId: string, at: number) {
  return {
    type: 'extension',
    extType: 'plugin.p_Zml4dHVyZQ.context',
    payload: { runId },
    at,
    modelProjection: {
      version: 1,
      kind: 'operation',
      operation: { kind: 'slot', slot: 'fixture', role: 'user', audience: { runId }, content: [] },
    },
    uiPresentation: {
      version: 1,
      kind: 'descriptor',
      descriptor: { title: `过程 ${runId}`, icon: 'database', blocks: [] },
    },
  };
}

it('历史回放把本轮前置展示放在提问之后，且不挪动上一轮迟到的展示', () => {
  const events = replayEvents(
    records([
      { type: 'session.started', sessionId: 'session-1' },
      { type: 'run.model', runId: 'run-1', at: 110 },
      card('run-1', 120),
      { type: 'user.message', text: '第一轮', at: 100 },
      { type: 'assistant.message', text: '第一轮回答', at: 130 },
      card('run-1', 205),
      { type: 'run.model', runId: 'run-2', at: 210 },
      card('run-1', 225),
      card('run-2', 230),
      { type: 'user.message', text: '第二轮', at: 200 },
      { type: 'assistant.message', text: '第二轮回答', at: 240 },
    ]),
  );
  const positions = events.flatMap((event, index) => {
    if (event.type === 'notice' && event.code === REPLAY_NOTICE_CODES.user) {
      return [[String(event.message), index] as const];
    }
    if (event.type === '$unknown' && typeof event.payload === 'object' && event.payload !== null) {
      const display = (event.payload as { display?: { title?: string } }).display;
      return display?.title === undefined ? [] : [[display.title, index] as const];
    }
    return [];
  });
  expect(positions.map(([title]) => title)).toEqual([
    '第一轮',
    '过程 run-1',
    '过程 run-1',
    '过程 run-1',
    '第二轮',
    '过程 run-2',
  ]);
});

it('缺少标准归属的卡片即使处在新前置窗口也不移动', () => {
  const events = replayEvents(
    records([
      { type: 'run.model', runId: 'run-2', at: 210 },
      { ...card('run-1', 220), modelProjection: { version: 1, kind: 'none' } },
      card('run-2', 230),
      { type: 'user.message', text: '第二轮', at: 200 },
    ]),
  );
  const types = events.slice(0, 4).map((event) => {
    if (event.type === 'notice' && event.code === REPLAY_NOTICE_CODES.user) {
      return 'user';
    }
    return event.type === '$unknown' ? 'view' : 'other';
  });
  expect(types).toEqual(['other', 'view', 'user', 'view']);
});

it('同一运行的上一轮迟到展示与下一轮前置展示无法区分时保留日志顺序', () => {
  const events = replayEvents(
    records([
      { type: 'run.model', runId: 'run-1', at: 110 },
      { type: 'user.message', text: '第一轮', at: 100 },
      { type: 'assistant.message', text: '第一轮回答', at: 130 },
      card('run-1', 220),
      { type: 'user.message', text: '第二轮', at: 200 },
      { type: 'assistant.message', text: '第二轮回答', at: 240 },
    ]),
  );
  const positions = events.flatMap((event) => {
    if (event.type === 'notice' && event.code === REPLAY_NOTICE_CODES.user) {
      return [String(event.message)];
    }
    if (event.type === '$unknown' && typeof event.payload === 'object' && event.payload !== null) {
      const display = (event.payload as { display?: { title?: string } }).display;
      return display?.title === undefined ? [] : [display.title];
    }
    return [];
  });
  expect(positions).toEqual(['第一轮', '过程 run-1', '第二轮']);
});

it('缺少提交时间时保持日志顺序，不猜测轮次', () => {
  const events = replayEvents(
    records([
      { type: 'run.model', runId: 'run-1', at: 110 },
      card('run-1', 120),
      { type: 'user.message', text: '提问' },
    ]),
  );
  const ordered = events.filter(
    (event) =>
      event.type === '$unknown' ||
      (event.type === 'notice' && event.code === REPLAY_NOTICE_CODES.user),
  );
  expect(ordered[0]?.type).toBe('$unknown');
  expect(ordered[1]).toMatchObject({ type: 'notice', code: REPLAY_NOTICE_CODES.user });
});

it('桌面回放保留消息所属的运行，迟到展示仍归原运行', () => {
  const events = replayEvents(
    records([
      { type: 'run.model', runId: 'run-1', at: 110 },
      { type: 'user.message', text: '第一轮', at: 100 },
      { type: 'assistant.message', text: '答复', at: 130 },
      { type: 'run.model', runId: 'run-2', at: 210 },
      { type: 'user.message', text: '第二轮', at: 200 },
      card('run-1', 225),
    ]),
    { preserveRunScope: true },
  );
  expect(
    events.map(runScopedReplayFrameOf).flatMap((frame) => {
      if (frame?.event.type === 'notice' && frame.event.code === REPLAY_NOTICE_CODES.user) {
        return [frame.runId];
      }
      return frame?.event.type === '$unknown' ? [frame.runId] : [];
    }),
  ).toEqual(['run-1', 'run-2', 'run-1']);
});
