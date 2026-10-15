import { describe, expect, it } from 'vitest';

import { deriveMessages } from '@/session/derive.js';
import { replayEvents } from '@/session/replay.js';
import type { SessionEvent } from '@/session/types.js';
import type { StoredRecord } from '@/store/types.js';
import {
  RUN_SCOPED_REPLAY_FRAME_TYPE,
  runScopedReplayFrameOf,
  uiPresentationOf,
  unknownAgentEvent,
  type AgentEvent,
} from '@/protocol/index.js';

const PRIVATE = unknownAgentEvent('plugin.p_eA.message', { text: '私有帧正文', done: true });
const PORTABLE: readonly AgentEvent[] = [
  { type: 'message.delta', channel: 'answer', text: '标准正文', messageId: 'm' },
  { type: 'message.end', channel: 'answer', messageId: 'm' },
];

function record(seq: number, value: Record<string, unknown>): StoredRecord<SessionEvent> {
  return {
    seq,
    value: { type: 'extension', extType: 'plugin.p_eA.message', payload: {}, at: 1, ...value },
  } as StoredRecord<SessionEvent>;
}

function body(events: readonly AgentEvent[]): readonly AgentEvent[] {
  return events.filter((event) => event.type !== 'notice' && event.type !== 'run.finished');
}

describe('agent-events 展示判定的重放', () => {
  it('没有封存判定、宿主也没给本地钩子时只降级为带码提示', () => {
    const events = replayEvents([record(1, {})]);

    expect(body(events)).toEqual([]);
    expect(events[0]).toMatchObject({ type: 'notice', code: 'topos.replay.extension' });
  });

  it('原样展开私有帧；带轮次标识时套中性包裹帧，客户端能认回那一轮', () => {
    const uiPresentation = { version: 1, kind: 'agent-events', events: [PRIVATE] };
    const plain = body(replayEvents([record(1, { uiPresentation })]));
    const scoped = body(
      replayEvents([record(1, { uiPresentation: { ...uiPresentation, runId: 'turn-1' } })]),
    );

    expect(plain).toEqual([PRIVATE]);
    expect(scoped).toHaveLength(1);
    expect(scoped[0]).toMatchObject({
      type: '$unknown',
      unknownType: RUN_SCOPED_REPLAY_FRAME_TYPE,
    });
    expect(runScopedReplayFrameOf(scoped[0])).toEqual({ event: PRIVATE, runId: 'turn-1' });
  });

  it('只留作记录的那段（transcript: false）不进转录，终端也不展开；只认 false', () => {
    const sealed = {
      version: 1,
      kind: 'agent-events',
      events: [PRIVATE],
      runId: 'turn-1',
      correlation: { key: 'wi-1' },
      portable: PORTABLE,
      transcript: false,
    };

    expect(uiPresentationOf(sealed)).toMatchObject({ kind: 'agent-events', transcript: false });
    expect(body(replayEvents([record(1, { uiPresentation: sealed })]))).toEqual([]);
    expect(
      body(replayEvents([record(1, { uiPresentation: sealed })], { agentEvents: 'portable' })),
    ).toEqual([]);
    expect(uiPresentationOf({ ...sealed, transcript: true })).toBeUndefined();
  });

  it('终端取标准等价呈现且不套包裹；没有等价呈现才退回原帧', () => {
    const sealed = {
      version: 1,
      kind: 'agent-events',
      events: [PRIVATE],
      runId: 'turn-1',
      portable: PORTABLE,
    };

    expect(
      body(replayEvents([record(1, { uiPresentation: sealed })], { agentEvents: 'portable' })),
    ).toEqual(PORTABLE);
    const without = { ...sealed, portable: undefined };
    expect(
      body(replayEvents([record(1, { uiPresentation: without })], { agentEvents: 'portable' })),
    ).toEqual([PRIVATE]);
  });

  it('模型判定与展示判定互不牵连：同一条事件既可进模型，也可原样重放', () => {
    const target = record(1, {
      modelProjection: {
        version: 1,
        kind: 'operation',
        operation: { kind: 'message', role: 'user', content: [{ kind: 'text', text: '结论' }] },
      },
      uiPresentation: { version: 1, kind: 'agent-events', events: [PRIVATE] },
    });

    expect(deriveMessages('s', [target]).messages.map((m) => m.content)).toEqual([
      [{ kind: 'text', text: '结论' }],
    ]);
    expect(body(replayEvents([target]))).toEqual([PRIVATE]);
  });

  it('封存校验：冒充运行生命周期、空帧、超长、标准呈现夹私有帧、未知键与空关联键一律拒收', () => {
    const base = { version: 1, kind: 'agent-events', events: [PRIVATE] };
    const rejected = [
      { ...base, events: [{ type: 'run.finished', status: 'ok' }] },
      { ...base, events: [{ type: 'run.started', runId: 'x', sessionId: 's' }] },
      { ...base, events: [] },
      { ...base, events: Array.from({ length: 65 }, () => PRIVATE) },
      { ...base, events: [{ text: '没有类型' }] },
      { ...base, portable: [PRIVATE] },
      { ...base, runId: '' },
      { ...base, correlation: { key: '' } },
      { ...base, correlation: { key: 'k', extra: 1 } },
      { ...base, owner: 'self-reported' },
    ];

    expect(uiPresentationOf(base)).toEqual(base);
    expect(uiPresentationOf({ ...base, correlation: { key: 'k' } })).toMatchObject({
      correlation: { key: 'k' },
    });
    for (const value of rejected) {
      expect(uiPresentationOf(value), JSON.stringify(value).slice(0, 80)).toBeUndefined();
    }
    expect(() => replayEvents([record(1, { uiPresentation: rejected[0] })])).toThrow(
      /内联展示判定无效/u,
    );
  });
});
