import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { appendPresentedAssistantMessage } from '@/loop/presentation-materialization';
import type { RunState } from '@/loop/state';
import {
  TOOL_PRESENTATION_COMPLETED_TYPE,
  TOOL_PRESENTATION_RECEIPT_TYPE,
  toolPresentationCompletedPendingSeqOf,
  toolPresentationReceiptOf,
} from '@/protocol/tool-presentation';
import { deriveMessages, maskBoundaryOf } from '@/session/derive';
import { SessionError, forkSession, openSessionLog, type SessionLog } from '@/session/log';
import { registerModelVisibleEvent } from '@/session/model-visible';
import { inspectPresentationMaterialization } from '@/session/presentation-materialization';
import type { CompactionSummaryEvent, ModelMessage, SessionEvent } from '@/session/types';
import { createLocalEventStore } from '@/store/local/event-store';
import type { EventStore } from '@/store/types';
import type { Tool } from '@/tools/types';

const PARENT_TURNS: readonly SessionEvent[] = [
  { type: 'system.prompt', text: '你是 Topos。' },
  { type: 'user.message', text: '统计一下代码行数' },
  { type: 'assistant.message', text: '一共 1200 行。' },
  { type: 'user.message', text: '再按目录拆开' },
  { type: 'assistant.message', text: 'src 800，test 400。' },
];

function plain(messages: readonly ModelMessage[]): unknown[] {
  return messages.map((message) => ({ role: message.role, content: message.content }));
}

async function historyOf(log: SessionLog): Promise<unknown[]> {
  return plain(deriveMessages(log.sessionId, await log.records()).messages);
}

const PRESENTED_TOOL: Tool = {
  name: 'fork-fixture-tool',
  owner: '@fixture/fork-owner',
  description: '派生守卫夹具',
  inputSchema: { type: 'object', properties: {} },
  uiPresentation: { title: '派生守卫', tone: 'indigo', icon: 'shield' },
  execute: async () => ({ ok: true, output: '完成' }),
};

async function appendPresentedMessage(
  log: SessionLog,
  callIds: readonly string[] = ['fork-call'],
): Promise<void> {
  const message: SessionEvent = {
    type: 'assistant.message',
    toolCalls: callIds.map((callId) => ({ callId, name: PRESENTED_TOOL.name })),
  };
  const state = { options: { log, tools: [PRESENTED_TOOL] } } as unknown as RunState;
  await appendPresentedAssistantMessage(state, message, message.toolCalls ?? []);
}

let root = '';
let store: EventStore<SessionEvent>;
let parent: SessionLog;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-session-fork-'));
  store = createLocalEventStore<SessionEvent>({ root });
  parent = openSessionLog({ store, sessionId: 'parent' });
  await parent.append(PARENT_TURNS);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('session/log 会话派生', () => {
  it('从末尾派生：子会话投影出的历史与父会话逐条一致', async () => {
    const child = await forkSession({ source: parent, sessionId: 'child' });

    expect(await historyOf(child)).toEqual(await historyOf(parent));
  });

  it('从中间位置派生：子会话只含该位置之前的内容', async () => {
    const child = await forkSession({ source: parent, sessionId: 'child', atSeq: 3 });

    expect(await historyOf(child)).toEqual([
      { role: 'system', content: [{ kind: 'text', text: '你是 Topos。' }] },
      { role: 'user', content: [{ kind: 'text', text: '统计一下代码行数' }] },
      { role: 'assistant', content: [{ kind: 'text', text: '一共 1200 行。' }] },
    ]);
  });

  it('派生后两个会话各自追加，互不影响', async () => {
    const child = await forkSession({ source: parent, sessionId: 'child', atSeq: 3 });

    await child.append([{ type: 'user.message', text: '子会话的问题' }]);
    await parent.append([{ type: 'user.message', text: '父会话的问题' }]);

    const childTexts = (await historyOf(child)).map((message) => JSON.stringify(message));
    const parentTexts = (await historyOf(parent)).map((message) => JSON.stringify(message));

    expect(childTexts.some((text) => text.includes('子会话的问题'))).toBe(true);
    expect(childTexts.some((text) => text.includes('父会话的问题'))).toBe(false);
    expect(parentTexts.some((text) => text.includes('父会话的问题'))).toBe(true);
    expect(parentTexts.some((text) => text.includes('子会话的问题'))).toBe(false);
  });

  it('种子事件在子日志里重新发号，出身戳指向子会话自己的记录', async () => {
    const child = await forkSession({ source: parent, sessionId: 'child', atSeq: 3 });

    const history = deriveMessages('child', await child.records());

    expect(history.messages.map((message) => message.origin.sessionId)).toEqual([
      'child',
      'child',
      'child',
    ]);
    expect(history.messages.map((message) => message.origin.seq)).toEqual([2, 3, 4]);
  });

  it('子日志第一条记录就写明出身：来源会话与派生位置', async () => {
    const child = await forkSession({ source: parent, sessionId: 'child', atSeq: 3 });

    const records = await child.records();

    expect(records[0]?.value).toEqual({
      type: 'session.forked',
      parentSessionId: 'parent',
      parentSeq: 3,
      seedCount: 3,
    });
  });

  it('派生是重新落盘的副本：换新进程重新打开子会话，历史照样在', async () => {
    await forkSession({ source: parent, sessionId: 'child', atSeq: 3 });

    const reopened = openSessionLog({
      store: createLocalEventStore<SessionEvent>({ root }),
      sessionId: 'child',
    });

    expect(await historyOf(reopened)).toHaveLength(3);
  });

  it('派生到一个已有内容的会话被拒绝——那会把两段历史缝在一起', async () => {
    const occupied = openSessionLog({ store, sessionId: 'occupied' });
    await occupied.append([{ type: 'user.message', text: '我先来的' }]);

    await expect(forkSession({ source: parent, sessionId: 'occupied' })).rejects.toBeInstanceOf(
      SessionError,
    );
  });

  it('派生位置超出父会话末尾被拒绝，不静默截到末尾', async () => {
    await expect(
      forkSession({ source: parent, sessionId: 'child', atSeq: 99 }),
    ).rejects.toBeInstanceOf(SessionError);
  });

  it('可以派生到另一个 store（子会话落在别处），历史仍然一致', async () => {
    const elsewhere = await mkdtemp(path.join(tmpdir(), 'topos-session-fork-target-'));
    try {
      const child = await forkSession({
        source: parent,
        sessionId: 'child',
        store: createLocalEventStore<SessionEvent>({ root: elsewhere }),
      });

      expect(await historyOf(child)).toEqual(await historyOf(parent));
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });
});

describe('session/log 派生序号守卫', () => {
  it('完整展示回执批次按 parent→child 序号重绑并可继续追加', async () => {
    await appendPresentedMessage(parent);

    const child = await forkSession({ source: parent, sessionId: 'child' });
    const records = await child.records();
    const state = inspectPresentationMaterialization(records);
    const receipt = records.find(
      (record) =>
        record.value.type === 'extension' &&
        record.value.extType === TOOL_PRESENTATION_RECEIPT_TYPE,
    );
    const completed = records.find(
      (record) =>
        record.value.type === 'extension' &&
        record.value.extType === TOOL_PRESENTATION_COMPLETED_TYPE,
    );

    expect(state.conflicts).toEqual([]);
    expect(state.unresolved).toEqual([]);
    expect(
      receipt?.value.type === 'extension'
        ? toolPresentationReceiptOf(receipt.value.payload)
        : undefined,
    ).toMatchObject({
      callId: 'fork-call',
      targetSeq: 7,
    });
    expect(
      completed?.value.type === 'extension'
        ? toolPresentationCompletedPendingSeqOf(completed.value.payload)
        : undefined,
    ).toBe(8);
    expect(await historyOf(child)).toEqual(await historyOf(parent));

    await child.append([{ type: 'user.message', text: '派生后继续' }]);
    expect(await child.lastSeq()).toBe(11);
  });

  it.each([
    ['source', 6],
    ['pending', 7],
    ['receipt', 8],
  ])('派生点截在展示批次的 %s 后时拒绝且目标流保持为空', async (_label, atSeq) => {
    await appendPresentedMessage(parent);

    await expect(forkSession({ source: parent, sessionId: 'child', atSeq })).rejects.toMatchObject({
      code: 'FORK_REBASE_REQUIRED',
    });
    expect(await openSessionLog({ store, sessionId: 'child' }).lastSeq()).toBe(0);
  });

  it('同一 source 的多份 receipt 共用映射后 identity 仍唯一', async () => {
    await appendPresentedMessage(parent, ['fork-call-a', 'fork-call-b']);

    const child = await forkSession({ source: parent, sessionId: 'child' });
    const records = await child.records();
    const receipts = records.flatMap((record) => {
      if (
        record.value.type !== 'extension' ||
        record.value.extType !== TOOL_PRESENTATION_RECEIPT_TYPE
      ) {
        return [];
      }
      const receipt = toolPresentationReceiptOf(record.value.payload);
      return receipt === undefined ? [] : [receipt];
    });

    expect(receipts.map((receipt) => [receipt.callId, receipt.targetSeq])).toEqual([
      ['fork-call-a', 7],
      ['fork-call-b', 7],
    ]);
    expect(inspectPresentationMaterialization(records).conflicts).toEqual([]);
  });

  it('包含压缩替换边界的来源在子会话中重绑序号', async () => {
    const off = registerModelVisibleEvent<CompactionSummaryEvent>(
      'compaction.summary',
      (event) => ({
        kind: 'replace',
        role: 'user',
        content: [{ kind: 'text', text: event.summary }],
        replacesThroughSeq: event.replacesThroughSeq,
      }),
    );
    await parent.append([
      { type: 'compaction.summary', summary: '压缩摘要', replacesThroughSeq: 3 },
    ]);

    try {
      const child = await forkSession({ source: parent, sessionId: 'child' });
      const parentRecords = await parent.records();
      const childRecords = await child.records();
      const summary = childRecords.find((record) => record.value.type === 'compaction.summary');

      expect(summary).toMatchObject({
        seq: 7,
        value: {
          type: 'compaction.summary',
          summary: '压缩摘要',
          replacesThroughSeq: 4,
        },
      });
      expect(await historyOf(child)).toEqual(await historyOf(parent));
      expect(maskBoundaryOf(parentRecords)).toBe(3);
      expect(maskBoundaryOf(childRecords)).toBe(4);
    } finally {
      off();
    }
  });
});
