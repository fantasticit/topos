import { describe, expect, it } from 'vitest';
import type { DocStore, SessionEvent, SessionLog, StoredRecord } from '@topos/core';
import { extensionReplayPayloadOf, modelVisibleKeys } from '@topos/core/extension';
import { EXTERNAL_MESSAGE_EVENT, EXTERNAL_RESULT_EVENT } from '@/session-events.js';
import { deliverExternalInbox, deliversToOwnerInbox } from '@/delivery.js';
import type { ExternalManager } from '@/task-manager.js';
import { scopeKey, workspacePrefix } from '@/scope.js';

function fakeLog(sessionId: string, existing: readonly SessionEvent[] = []) {
  const rows = [...existing];
  const log = {
    sessionId,
    async append(events: readonly SessionEvent[]) {
      rows.push(...events);
      return { from: rows.length - events.length + 1, to: rows.length };
    },
    async records(): Promise<readonly StoredRecord<SessionEvent>[]> {
      return rows.map((value, index) => ({ seq: index + 1, value }) as StoredRecord<SessionEvent>);
    },
  };
  return { log: log as unknown as SessionLog, rows };
}

function inboxFixture(entries: readonly Record<string, unknown>[], userId = 'local') {
  const documents = new Map<string, string>();
  const deleted: string[] = [];
  const locks: string[] = [];
  let depth = 0;
  let overlapped = false;
  const docs = {
    async read(key: string) {
      return documents.get(key) ?? null;
    },
    async write(key: string, value: string) {
      documents.set(key, value);
    },
    async exists(key: string) {
      return documents.has(key);
    },
    async delete(key: string) {
      deleted.push(key);
      return documents.delete(key);
    },
    async list(prefix = '') {
      return [...documents.keys()].filter((key) => key.startsWith(prefix));
    },
    async runExclusive<T>(key: string, action: () => Promise<T>) {
      locks.push(key);
      overlapped ||= depth > 0;
      depth += 1;
      try {
        return await action();
      } finally {
        depth -= 1;
      }
    },
  } satisfies DocStore;
  const manager = {
    options: { docs, userId },
    async inbox() {
      return entries;
    },
  } as unknown as ExternalManager;
  return { docs, documents, deleted, locks, manager, overlapped: () => overlapped };
}

/**
 * 本会话刚在这一片修过一个真实缺陷：**成员的结论被团长的收件箱吃掉**。
 * 收件箱这条路会把整个收件箱读空、写进派活方的会话日志、再把那份 doc 删掉；
 * 团队成员的结论只走黑板，经过这里的唯一效果就是被清空。
 */
describe('结论走不走派活方的收件箱', () => {
  it('团队成员的结论一个字都不进收件箱', () => {
    expect(deliversToOwnerInbox({ origin: 'member' })).toBe(false);
  });

  it('用户自己 @ 出来的那条照旧进收件箱', () => {
    // 不带这一格就是「用户 @ 出来的那一次」，收件箱是它的专用通道。
    expect(deliversToOwnerInbox({})).toBe(true);
  });
});

describe('收件箱投递', () => {
  it('把未投递的结论逐条写进派活方会话，并删掉已消费的收件箱条目', async () => {
    const fixture = inboxFixture([
      { instructionId: 'i-1', text: '外部执行结果：\n第一条', key: 'inbox/a.json' },
      { instructionId: 'i-2', text: '外部执行结果：\n第二条', key: 'inbox/b.json' },
    ]);
    const { log, rows } = fakeLog('owner');

    await deliverExternalInbox(fixture.manager, log, 'workspace');

    expect(rows).toEqual([
      {
        type: 'extension',
        extType: EXTERNAL_RESULT_EVENT,
        at: expect.any(Number),
        payload: { instructionId: 'i-1', text: '外部执行结果：\n第一条', key: 'inbox/a.json' },
        // 模型读到什么在写入时封存，与载荷里的正文逐字节一致。
        modelProjection: {
          version: 1,
          kind: 'operation',
          operation: {
            kind: 'message',
            role: 'user',
            content: [{ kind: 'text', text: '外部执行结果：\n第一条' }],
          },
        },
      },
      {
        type: 'extension',
        extType: EXTERNAL_RESULT_EVENT,
        at: expect.any(Number),
        payload: { instructionId: 'i-2', text: '外部执行结果：\n第二条', key: 'inbox/b.json' },
        // 模型读到什么在写入时封存，与载荷里的正文逐字节一致。
        modelProjection: {
          version: 1,
          kind: 'operation',
          operation: {
            kind: 'message',
            role: 'user',
            content: [{ kind: 'text', text: '外部执行结果：\n第二条' }],
          },
        },
      },
    ]);
    expect(fixture.deleted).toEqual(['inbox/a.json', 'inbox/b.json']);
  });

  it('日志里已有同一轮结论时不再写第二遍，但仍把收件箱条目清掉', async () => {
    const fixture = inboxFixture([
      { instructionId: 'i-1', text: '外部执行结果：\n第一条', key: 'inbox/a.json' },
      { instructionId: 'i-2', text: '外部执行结果：\n第二条', key: 'inbox/b.json' },
    ]);
    const { log, rows } = fakeLog('owner', [
      {
        type: 'extension',
        extType: EXTERNAL_RESULT_EVENT,
        at: 1,
        payload: { instructionId: 'i-1' },
      },
      { type: 'user.message', text: '继续', at: 2 },
    ]);

    await deliverExternalInbox(fixture.manager, log, 'workspace');

    expect(rows.filter((row) => row.type === 'extension')).toHaveLength(2);
    expect(
      rows.flatMap((row) => (row.type === 'extension' ? [row.payload.instructionId] : [])),
    ).toEqual(['i-1', 'i-2']);
    // 已投过的那条也要清掉，否则它每一轮都被重新读出来。
    expect(fixture.deleted).toEqual(['inbox/a.json', 'inbox/b.json']);
  });

  it('没有落盘键的条目只写日志，不去删一个不存在的文档', async () => {
    const fixture = inboxFixture([{ instructionId: 'i-3', text: '外部执行结果：\n内联' }]);
    const { log, rows } = fakeLog('owner');

    await deliverExternalInbox(fixture.manager, log, 'workspace');

    expect(rows).toHaveLength(1);
    expect(fixture.deleted).toEqual([]);
  });

  it('收件箱为空时既不写日志也不删文档', async () => {
    const fixture = inboxFixture([]);
    const { log, rows } = fakeLog('owner');

    await deliverExternalInbox(fixture.manager, log, 'workspace');

    expect(rows).toEqual([]);
    expect(fixture.deleted).toEqual([]);
  });

  it('整段投递在会话级互斥里进行，否则同一轮结论会被写两遍', async () => {
    const fixture = inboxFixture([{ instructionId: 'i-1', text: '结论', key: 'inbox/a.json' }]);
    const { log } = fakeLog('owner');

    await deliverExternalInbox(fixture.manager, log, 'workspace');

    expect(fixture.locks).toEqual([
      `${workspacePrefix({ userId: 'local', workspaceId: 'workspace' })}/delivery/${scopeKey('owner')}.json`,
    ]);
    expect(fixture.overlapped()).toBe(false);
  });

  it('存储不提供互斥时当场失败，而不是无锁地投一遍', async () => {
    const fixture = inboxFixture([{ instructionId: 'i-1', text: '结论' }]);
    const manager = {
      options: { docs: { ...fixture.docs, runExclusive: undefined }, userId: 'local' },
      inbox: fixture.manager.inbox.bind(fixture.manager),
    } as unknown as ExternalManager;
    const { log, rows } = fakeLog('owner');

    await expect(deliverExternalInbox(manager, log, 'workspace')).rejects.toThrow();
    expect(rows).toEqual([]);
  });
});

describe('结论的模型判定在写入时封存', () => {
  it('不向进程全局登记任何投影器或观察回放解析器', () => {
    expect(modelVisibleKeys()).not.toContain(EXTERNAL_RESULT_EVENT);
    expect(modelVisibleKeys()).not.toContain(EXTERNAL_MESSAGE_EVENT);
    expect(
      extensionReplayPayloadOf({
        type: 'extension',
        extType: EXTERNAL_MESSAGE_EVENT,
        payload: { text: '外部消息', instructionId: 'private-message-id' },
      }),
    ).toBeUndefined();
    expect(
      extensionReplayPayloadOf({
        type: 'extension',
        extType: EXTERNAL_RESULT_EVENT,
        payload: { text: '外部结论', instructionId: 'private-result-id' },
      }),
    ).toBeUndefined();
  });
});
