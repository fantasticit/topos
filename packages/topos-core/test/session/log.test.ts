import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRegistry } from '@/registry/index';
import { defineWaterfall } from '@/registry/events';
import {
  SESSION_EVENT_APPENDED,
  SessionError,
  openSessionLog,
  streamIdForSession,
  type SessionAppended,
} from '@/session/log';
import { isModelVisible, MODEL_VISIBLE_EVENT_TYPES } from '@/session/types';
import type { SessionEvent } from '@/session/types';
import { createLocalEventStore } from '@/store/local/event-store';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-session-log-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function newLog(sessionId = 'sess-1') {
  return openSessionLog({ store: createLocalEventStore<SessionEvent>({ root }), sessionId });
}

describe('session/log 只追加的会话日志', () => {
  it('追加返回连续序号区间，与流内已有序号衔接', async () => {
    const log = newLog();

    const first = await log.append([
      { type: 'user.message', text: '一' },
      { type: 'user.message', text: '二' },
    ]);
    const second = await log.append([{ type: 'user.message', text: '三' }]);

    expect(first).toEqual({ from: 1, to: 2 });
    expect(second).toEqual({ from: 3, to: 3 });
    expect(await log.lastSeq()).toBe(3);
  });

  it('read(fromSeq) 只吐该位置之后的记录', async () => {
    const log = newLog();
    await log.append([
      { type: 'user.message', text: '一' },
      { type: 'user.message', text: '二' },
      { type: 'user.message', text: '三' },
    ]);

    const tail: number[] = [];
    for await (const record of log.read(2)) {
      tail.push(record.seq);
    }

    expect(tail).toEqual([3]);
  });

  it('records(upToSeq) 截断到指定位置，用于重放与派生', async () => {
    const log = newLog();
    await log.append([
      { type: 'user.message', text: '一' },
      { type: 'user.message', text: '二' },
      { type: 'user.message', text: '三' },
    ]);

    const records = await log.records({ upToSeq: 2 });

    expect(records.map((record) => record.seq)).toEqual([1, 2]);
  });

  it('会话 id 到流 id 的映射由会话层建立，store 不认识会话', async () => {
    const log = openSessionLog({
      store: createLocalEventStore<SessionEvent>({ root }),
      sessionId: 'sess-1',
      streamId: 'custom-stream',
    });
    await log.append([{ type: 'user.message', text: '一' }]);

    expect(streamIdForSession('sess-1')).toBe('sess-1');
    expect(log.streamId).toBe('custom-stream');
    expect(await log.store.lastSeq('custom-stream')).toBe(1);
    expect(await log.store.lastSeq('sess-1')).toBe(0);
  });

  it('会话 id 拼不出路径：非法 id 在建日志时就被拒绝', () => {
    const store = createLocalEventStore<SessionEvent>({ root });

    expect(() => openSessionLog({ store, sessionId: '../escape' })).toThrow(SessionError);
    expect(() => openSessionLog({ store, sessionId: '' })).toThrow(SessionError);
  });
});

describe('session/log 与 registry 的会话域事件', () => {
  it('追加成功后才派发会话域事件，载荷带上落定的序号', async () => {
    const registry = createRegistry();
    const seen: SessionAppended[] = [];
    registry.events.on(SESSION_EVENT_APPENDED, (payload) => {
      seen.push(payload);
    });
    const log = openSessionLog({
      store: createLocalEventStore<SessionEvent>({ root }),
      sessionId: 'sess-1',
      events: registry.events,
    });

    await log.append([
      { type: 'user.message', text: '一' },
      { type: 'session.notice', level: 'info', message: '二' },
    ]);

    expect(seen).toHaveLength(1);
    expect(seen[0]?.sessionId).toBe('sess-1');
    expect(seen[0]?.records.map((record) => record.seq)).toEqual([1, 2]);
  });

  it('空追加不派发事件——没发生的事不该有通知', async () => {
    const registry = createRegistry();
    const listener = vi.fn();
    registry.events.on(SESSION_EVENT_APPENDED, listener);
    const log = openSessionLog({
      store: createLocalEventStore<SessionEvent>({ root }),
      sessionId: 'sess-1',
      events: registry.events,
    });

    await log.append([]);

    expect(listener).not.toHaveBeenCalled();
  });

  it('会话域拿不到瀑布语义：想拦截"已经写进日志的事实"从定义处就被拒', () => {
    expect(() => defineWaterfall('session', 'event.appended')).toThrow(
      /WATERFALL_NOT_ALLOWED_IN_SESSION/,
    );
    expect(SESSION_EVENT_APPENDED.mode).toBe('serial');
  });
});

describe('session/types 模型可见事件的登记', () => {
  it('模型可见与记账两类事件被明确区分，投影只认前者', () => {
    expect(isModelVisible({ type: 'user.message', text: '一' })).toBe(true);
    expect(isModelVisible({ type: 'system.prompt', text: '一' })).toBe(true);
    expect(isModelVisible({ type: 'session.notice', level: 'info', message: '一' })).toBe(false);
    expect(
      isModelVisible({ type: 'session.forked', parentSessionId: 'p', parentSeq: 1, seedCount: 1 }),
    ).toBe(false);
  });

  it('模型可见事件清单穷举了全部会进入模型请求的输入种类', () => {
    expect([...MODEL_VISIBLE_EVENT_TYPES].sort()).toEqual([
      'assistant.message',
      'compaction.summary',
      'memory.injected',
      'subagent.report',
      'system.prompt',
      'tool.result',
      'user.message',
      'work.injected',
    ]);
  });
});
