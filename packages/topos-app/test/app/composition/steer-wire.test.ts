/**
 * **插话（U08）在界面数据层的接线**：线上的 `steerable` / 队列项 `delivery` / 插话那一句的帧
 * 经白名单重建进直播状态与转录；提交那一侧先交 `session.steer`，答不收、出错或附图时照常排队。
 */
import { describe, expect, it, vi } from 'vitest';
import { createServerJournal, REPLAY_NOTICE_CODES, wireFrameOf } from '@topos/core/protocol';

import { emptyLive, reduceLive, type LiveState } from '@/app/composition/live-state.js';
import { submitTurn } from '@/features/conversation/data/session-commands.js';
import { parseClientEnvelope } from '@/platform/host/contracts/client-envelope.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

const SESSION = 's1';

function apply(state: LiveState, wire: unknown): LiveState {
  const envelope = parseClientEnvelope(wire);
  expect(envelope).toBeDefined();
  return reduceLive(state, { type: 'envelope', envelope: envelope! });
}

function withSession(): LiveState {
  return reduceLive(emptyLive(), {
    type: 'put-session',
    session: { sessionId: SESSION, workspaceId: 'w1', phase: 'idle', pendingRequests: [] },
  });
}

describe('插话在直播状态与转录里', () => {
  it('状态信封的 steerable 进会话、下一条不带即撤；队列项的插话标记保住', () => {
    let state = apply(withSession(), {
      type: 'status',
      sessionId: SESSION,
      phase: 'running',
      steerable: true,
    });
    expect(state.sessions[0]?.steerable).toBe(true);
    state = apply(state, { type: 'status', sessionId: SESSION, phase: 'idle' });
    expect(state.sessions[0]?.steerable).toBeUndefined();

    state = apply(state, {
      type: 'queue',
      sessionId: SESSION,
      items: [
        { id: 'a', text: '排着的', at: 1 },
        { id: 'b', text: '插话', at: 2, delivery: 'steer' },
      ],
    });
    expect(state.queues[SESSION]?.map((item) => item.delivery)).toEqual([undefined, 'steer']);
  });

  it('标了插话的用户那一句在转录里带标记；普通那一句不带', () => {
    const journal = createServerJournal({ runId: 'r1' });
    const notice = (message: string, delivery?: 'steer') =>
      journal.event({
        type: 'notice',
        level: 'info',
        code: REPLAY_NOTICE_CODES.user,
        message,
        ...(delivery === undefined ? {} : { delivery }),
      });
    const state = apply(withSession(), {
      type: 'frames',
      sessionId: SESSION,
      frames: [notice('改文档'), notice('只改 docs', 'steer')].map(wireFrameOf),
    });
    const users = state.transcripts[SESSION]?.rows.filter((row) => row.role === 'user') ?? [];
    expect(users.map((row) => [row.text, row.delivery])).toEqual([
      ['改文档', undefined],
      ['只改 docs', 'steer'],
    ]);
  });
});

function bridgeAnswering(steer: () => Promise<unknown>) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const bridge = {
    call: vi.fn(async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      return method === 'session.steer' ? steer() : {};
    }),
  } as unknown as HostBridge;
  return { bridge, methods: () => calls.map((one) => one.method), calls };
}

const steerTurn = (bridge: HostBridge, images?: readonly string[]) =>
  submitTurn(
    bridge,
    SESSION,
    '只改 docs',
    'read-only',
    undefined,
    undefined,
    undefined,
    undefined,
    'in-1',
    undefined,
    images,
    'steer',
  );

describe('提交那一侧：先插话，接不住即排队', () => {
  it('宿主收下：只发 session.steer，不再提交', async () => {
    const { bridge, methods, calls } = bridgeAnswering(async () => ({ accepted: true }));
    await steerTurn(bridge);
    expect(methods()).toEqual(['session.steer']);
    expect(calls[0]?.params).toEqual({ sessionId: SESSION, text: '只改 docs', inputId: 'in-1' });
  });

  it('宿主答不收或旧宿主不认这个方法：照常提交（排队）', async () => {
    const refused = bridgeAnswering(async () => ({ accepted: false }));
    await steerTurn(refused.bridge);
    expect(refused.methods()).toEqual(['session.steer', 'session.submit']);

    const unknown = bridgeAnswering(async () => {
      throw new Error('Method not found');
    });
    await steerTurn(unknown.bridge);
    expect(unknown.methods()).toEqual(['session.steer', 'session.submit']);
  });

  it('附了图的那一句不走插话，直接排队', async () => {
    const { bridge, methods } = bridgeAnswering(async () => ({ accepted: true }));
    await steerTurn(bridge, ['uploads/a.png']);
    expect(methods()).toEqual(['session.submit']);
  });
});
