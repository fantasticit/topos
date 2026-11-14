import { describe, expect, it } from 'vitest';

import {
  applyEnvelope,
  emptyLive,
  reduceLive,
  upsertSession,
} from '@/app/composition/live-state.js';
import type { ServerFrame } from '@topos/core/protocol';
import { FILE_OWNER, publishedFileWireEvent } from '@/../test/fixtures/file-frames';

function eventFrame(seq: number, type: string, extra: Record<string, unknown> = {}): ServerFrame {
  return {
    v: 2,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'event',
    event: { type, ...extra },
  } as ServerFrame;
}

function permissionFrame(id: string): ServerFrame {
  return {
    v: 2,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'request',
    id,
    request: {
      type: 'permission',
      violation: { kind: 'path.outside', path: '/x', workspaceRoot: '/w', access: 'write' },
    },
  } as ServerFrame;
}

function inputFrame(id: string): ServerFrame {
  return {
    v: 2,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'request',
    id,
    request: { type: 'input', prompt: '?' },
  } as ServerFrame;
}

describe('直播状态', () => {
  it('实时帧里的每份文件都会进入本会话文件表（按事件类型的 owner），后续发布不会停在旧列表', () => {
    let state = upsertSession(emptyLive(), {
      sessionId: 's1',
      workspaceId: 'w',
      phase: 'running',
      pendingRequests: [],
    });
    const published = (seq: number, id: string, name: string): ServerFrame =>
      ({
        ...eventFrame(seq, 'notice'),
        event: publishedFileWireEvent({
          id,
          name,
          mediaType: 'text/markdown',
          bytes: seq * 10,
        }),
      }) as unknown as ServerFrame;

    state = applyEnvelope(state, {
      type: 'frame',
      sessionId: 's1',
      frame: published(1, 'a1', '一.md'),
    });
    state = applyEnvelope(state, {
      type: 'frame',
      sessionId: 's1',
      frame: published(2, 'a2', '二.md'),
    });

    expect(state.files.map((item) => [item.owner, item.id, item.name, item.sessionId])).toEqual([
      [FILE_OWNER, 'a1', '一.md', 's1'],
      [FILE_OWNER, 'a2', '二.md', 's1'],
    ]);
  });

  it('status 只改对应会话相位，不改另一会话', () => {
    let state = reduceLive(emptyLive(), {
      type: 'hydrate',
      sessions: [
        { sessionId: 'a', workspaceId: 'w', phase: 'idle', pendingRequests: [] },
        { sessionId: 'b', workspaceId: 'w', phase: 'idle', pendingRequests: [] },
      ],
    });
    state = applyEnvelope(state, { type: 'status', sessionId: 'b', phase: 'needs-input' });
    expect(state.sessions.map((session) => [session.sessionId, session.phase])).toEqual([
      ['a', 'idle'],
      ['b', 'needs-input'],
    ]);
  });

  it('permission 请求钉在所属会话，frame 进入该会话转录', () => {
    let state = upsertSession(emptyLive(), {
      sessionId: 's1',
      workspaceId: 'w',
      phase: 'running',
      pendingRequests: [],
    });
    state = applyEnvelope(state, { type: 'frame', sessionId: 's1', frame: permissionFrame('ap1') });
    state = applyEnvelope(state, {
      type: 'frame',
      sessionId: 's1',
      frame: eventFrame(2, 'message.delta', { text: 'hi', channel: 'answer' }),
    });
    const row = state.transcripts.s1;
    expect([
      state.sessions[0]?.pendingRequests[0]?.id,
      state.sessions[0]?.phase,
      row?.rows.some((item) => item.kind === 'text'),
    ]).toEqual(['ap1', 'needs-input', true]);
  });

  it('input 请求入队且 kind 不再当成 approval 队列', () => {
    let state = upsertSession(emptyLive(), {
      sessionId: 's1',
      workspaceId: 'w',
      phase: 'running',
      pendingRequests: [],
    });
    state = applyEnvelope(state, { type: 'frame', sessionId: 's1', frame: inputFrame('q1') });
    expect(state.sessions[0]?.pendingRequests.map((item) => [item.id, item.request.type])).toEqual([
      ['q1', 'input'],
    ]);
    expect(state.transcripts.s1?.rows[0]?.kind).toBe('request');
    state = reduceLive(state, { type: 'answered', sessionId: 's1', requestId: 'q1' });
    expect(state.sessions[0]?.pendingRequests).toEqual([]);
    expect(state.sessions[0]?.requestOutcomes).toEqual({ q1: 'answered' });
  });

  it('answered 带 status 时记下对应 outcome', () => {
    let state = upsertSession(emptyLive(), {
      sessionId: 's1',
      workspaceId: 'w',
      phase: 'needs-input',
      pendingRequests: [
        {
          id: 'ap1',
          request: {
            type: 'permission',
            violation: { kind: 'path.outside', path: '/x', workspaceRoot: '/w', access: 'write' },
          },
        },
      ],
    });
    state = reduceLive(state, {
      type: 'answered',
      sessionId: 's1',
      requestId: 'ap1',
      status: 'rejected',
    });
    expect(state.sessions[0]?.pendingRequests).toEqual([]);
    expect(state.sessions[0]?.requestOutcomes).toEqual({ ap1: 'rejected' });
  });

  it('answered 带答案值时把值一起记进落点', () => {
    let state = upsertSession(emptyLive(), {
      sessionId: 's1',
      workspaceId: 'w',
      phase: 'needs-input',
      pendingRequests: [{ id: 'q1', request: { type: 'input', prompt: '往哪走？' } }],
    });
    state = reduceLive(state, {
      type: 'answered',
      sessionId: 's1',
      requestId: 'q1',
      status: 'answered',
      value: '东',
      choiceId: 'e',
    });
    expect(state.sessions[0]?.requestOutcomes).toEqual({
      q1: { status: 'answered', value: '东', choiceId: 'e' },
    });
  });

  it('hydrate 带来的 pendingRequests 不被清空', () => {
    const pending = [{ id: 'q1', request: { type: 'input' as const, prompt: 'x' } }];
    const state = reduceLive(emptyLive(), {
      type: 'hydrate',
      sessions: [
        { sessionId: 's1', workspaceId: 'w', phase: 'needs-input', pendingRequests: pending },
      ],
    });
    expect(state.sessions[0]?.pendingRequests).toEqual(pending);
  });

  it('新 request 入队不丢掉已有未决项', () => {
    let state = upsertSession(emptyLive(), {
      sessionId: 's1',
      workspaceId: 'w',
      phase: 'needs-input',
      pendingRequests: [{ id: 'old', request: { type: 'input', prompt: 'old' } }],
    });
    state = applyEnvelope(state, { type: 'frame', sessionId: 's1', frame: inputFrame('q1') });
    expect(state.sessions[0]?.pendingRequests.map((item) => item.id)).toEqual(['old', 'q1']);
  });

  it('运行回到 idle 时未决提问出队——会话已经结束，作答卡不该还钉在输入区', () => {
    let state = upsertSession(emptyLive(), {
      sessionId: 's1',
      workspaceId: 'w',
      phase: 'running',
      pendingRequests: [],
    });
    state = applyEnvelope(state, { type: 'frame', sessionId: 's1', frame: inputFrame('q1') });
    expect(state.sessions[0]?.pendingRequests.map((item) => item.id)).toEqual(['q1']);
    state = applyEnvelope(state, { type: 'status', sessionId: 's1', phase: 'idle' });
    expect(state.sessions[0]?.pendingRequests).toEqual([]);
    expect(state.sessions[0]?.phase).toBe('idle');
  });

  /*
   * 判据是**宿主说这是回放**，不是"会话相位看着像结束了"。
   *
   * 按相位判的那一版把活着的提问也丢了：一条刚建好的会话相位同样是 `idle`，
   * 于是新建会话后的第一个审批请求根本不显示（`app.live.test.tsx` 里两条当场红）。
   */
  it('回放进来的 request 帧不入队——点开历史会话会把内存里的提问帧再喂一遍', () => {
    let state = upsertSession(emptyLive(), {
      sessionId: 's1',
      workspaceId: 'w',
      phase: 'idle',
      pendingRequests: [],
    });
    state = applyEnvelope(state, {
      type: 'frame',
      sessionId: 's1',
      frame: inputFrame('q1'),
      replay: true,
    });
    expect(state.sessions[0]?.pendingRequests).toEqual([]);
  });

  it('刚建好的会话（同样是 idle）来了活的提问，照样要入队', () => {
    let state = upsertSession(emptyLive(), {
      sessionId: 's1',
      workspaceId: 'w',
      phase: 'idle',
      pendingRequests: [],
    });
    state = applyEnvelope(state, { type: 'frame', sessionId: 's1', frame: inputFrame('q1') });
    expect(state.sessions[0]?.pendingRequests.map((item) => item.id)).toEqual(['q1']);
  });

  it('session.list hydrate 不冲掉已有的任务标题', () => {
    let state = reduceLive(emptyLive(), {
      type: 'hydrate',
      sessions: [{ sessionId: 's1', workspaceId: 'w', phase: 'idle', pendingRequests: [] }],
    });
    state = reduceLive(state, { type: 'local-user', sessionId: 's1', text: '帮我写报告' });
    state = reduceLive(state, {
      type: 'hydrate',
      sessions: [{ sessionId: 's1', workspaceId: 'w', phase: 'idle', pendingRequests: [] }],
    });
    expect(state.sessions[0]?.preview).toBe('帮我写报告');
  });
});

it('外部回答的未决快照立即移除旧问题，保留其他问题和会话', () => {
  const pending = (id: string) => ({ id, request: { type: 'input' as const, prompt: '?' } });
  let state = upsertSession(emptyLive(), {
    sessionId: 's1',
    workspaceId: 'w',
    phase: 'needs-input',
    pendingRequests: [pending('q1'), pending('q2')],
  });
  state = upsertSession(state, {
    sessionId: 's2',
    workspaceId: 'w',
    phase: 'needs-input',
    pendingRequests: [pending('other')],
  });
  state = applyEnvelope(state, {
    type: 'status',
    sessionId: 's1',
    phase: 'needs-input',
    pending: [pending('q2')],
  });
  expect(
    state.sessions.find((s) => s.sessionId === 's1')?.pendingRequests.map((q) => q.id),
  ).toEqual(['q2']);
  expect(
    state.sessions.find((s) => s.sessionId === 's2')?.pendingRequests.map((q) => q.id),
  ).toEqual(['other']);
  state = applyEnvelope(state, {
    type: 'status',
    sessionId: 's1',
    phase: 'needs-input',
    pending: [],
  });
  expect(state.sessions.find((s) => s.sessionId === 's1')?.pendingRequests).toEqual([]);
});

it('保留宿主收场的失败与停止事实，并在下一轮清除', () => {
  const live = upsertSession(emptyLive(), {
    sessionId: 's1',
    workspaceId: 'ws',
    phase: 'running',
    pendingRequests: [],
  });
  const failed = applyEnvelope(live, {
    type: 'status',
    sessionId: 's1',
    phase: 'idle',
    reason: '请求未完成',
    failedUserFrameId: 'user-r1',
  });
  expect(failed.sessions[0]?.runOutcome).toBe('failed');
  expect(failed.sessions[0]?.failedUserFrameId).toBe('user-r1');
  const attached = applyEnvelope(failed, {
    type: 'status',
    sessionId: 's1',
    phase: 'idle',
    pending: [],
  });
  expect(attached.sessions[0]).toMatchObject({
    runOutcome: 'failed',
    failedUserFrameId: 'user-r1',
  });
  expect(
    applyEnvelope(failed, { type: 'status', sessionId: 's1', phase: 'error' }).sessions[0]
      ?.failedUserFrameId,
  ).toBeUndefined();
  const stopped = applyEnvelope(live, {
    type: 'status',
    sessionId: 's1',
    phase: 'idle',
    stopped: true,
  });
  expect(stopped.sessions[0]?.runOutcome).toBe('stopped');
  const listed = {
    sessionId: 's1',
    workspaceId: 'ws',
    phase: 'idle' as const,
    pendingRequests: [],
  };
  expect(reduceLive(failed, { type: 'hydrate', sessions: [listed] }).sessions[0]?.runOutcome).toBe(
    'failed',
  );
  expect(reduceLive(stopped, { type: 'hydrate', sessions: [listed] }).sessions[0]?.runOutcome).toBe(
    'stopped',
  );
  expect(
    reduceLive(failed, { type: 'hydrate', sessions: [{ ...listed, phase: 'running' }] }).sessions[0]
      ?.runOutcome,
  ).toBeUndefined();
  expect(
    applyEnvelope(failed, {
      type: 'status',
      sessionId: 's1',
      phase: 'running',
    }).sessions[0]?.runOutcome,
  ).toBeUndefined();
});

it('跨通道迟到的旧会话列表不能覆盖新终态，更新的列表仍可开始下一轮', () => {
  const running = {
    sessionId: 's',
    workspaceId: 'w',
    phase: 'running',
    statusRevision: 2,
    pendingRequests: [],
  } as const;
  const initial = upsertSession(emptyLive(), running);
  const failed = applyEnvelope(initial, {
    type: 'status',
    sessionId: 's',
    phase: 'idle',
    statusRevision: 3,
    reason: '失败',
    failedUserFrameId: 'user-s',
  });
  const late = reduceLive(failed, {
    type: 'hydrate',
    sessions: [{ ...running, title: '最新标题' }],
  });
  expect(late.sessions[0]).toMatchObject({
    phase: 'idle',
    statusRevision: 3,
    runOutcome: 'failed',
    failedUserFrameId: 'user-s',
    title: '最新标题',
  });
  const next = reduceLive(late, { type: 'hydrate', sessions: [{ ...running, statusRevision: 4 }] });
  expect(next.sessions[0]).toMatchObject({ phase: 'running', statusRevision: 4 });
  expect(next.sessions[0]?.failedUserFrameId).toBeUndefined();
});
