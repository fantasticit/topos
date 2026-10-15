import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  appendPresentedAssistantMessage,
  recoverToolPresentationReceipts,
} from '@/loop/presentation-materialization';
import type { RunState } from '@/loop/state';
import {
  MATERIALIZATION_PENDING_NOTICE_CODE,
  MATERIALIZATION_RECOVERED_NOTICE_CODE,
  TOOL_PRESENTATION_COMPLETED_TYPE,
  TOOL_PRESENTATION_PENDING_TYPE,
  TOOL_PRESENTATION_RECEIPT_TYPE,
  toolPresentationReceiptOf,
  toolPresentationReceiptPayload,
} from '@/protocol/tool-presentation';
import { createRegistry } from '@/registry/index';
import { SESSION_EVENT_APPENDED, openSessionLog } from '@/session/log';
import { digestOf } from '@/session/provenance';
import { replayEvents } from '@/session/replay';
import { inspectPresentationMaterialization } from '@/session/presentation-materialization';
import type { SessionEvent } from '@/session/types';
import { createLocalEventStore } from '@/store/local/event-store';
import type { EventStore } from '@/store/types';
import type { Tool } from '@/tools/types';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-presentation-materialization-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const TOOL: Tool = {
  name: 'opaque-tool-name',
  owner: '@fixture/tool-owner',
  description: '测试工具',
  inputSchema: { type: 'object', properties: {} },
  uiPresentation: { title: '连接外部服务', tone: 'indigo', icon: 'plug' },
  execute: async () => ({ ok: true, output: '完成' }),
};

function stateOf(
  log: ReturnType<typeof openSessionLog>,
  tool: Tool = TOOL,
  events?: (event: never) => void,
): RunState {
  return { options: { log, tools: [tool], events } } as unknown as RunState;
}

describe('工具展示回执的两阶段物化', () => {
  it('不支持流尾 CAS 的存储在任何首写前 fail-fast', async () => {
    const backing = createLocalEventStore<SessionEvent>({ root });
    const store: EventStore<SessionEvent> = {
      append: (stream, records) => backing.append(stream, records),
      read: (stream, fromSeq) => backing.read(stream, fromSeq),
      segments: (stream) => backing.segments(stream),
      lastSeq: (stream) => backing.lastSeq(stream),
    };
    const log = openSessionLog({ store, sessionId: 'sess-no-cas' });

    await expect(log.append([{ type: 'user.message', text: '不得写入' }])).rejects.toMatchObject({
      code: 'PROJECTION_MATERIALIZATION_CONFLICT',
    });
    await expect(
      log.appendStaged([{ type: 'user.message', text: '也不得写入' }], () => []),
    ).rejects.toMatchObject({ code: 'PROJECTION_MATERIALIZATION_CONFLICT' });
    expect(await backing.lastSeq('sess-no-cas')).toBe(0);
  });

  it('第二次追加失败不发布裸事实，重开日志后补齐回执再发布整个连续批次', async () => {
    const backing = createLocalEventStore<SessionEvent>({ root });
    let appendCount = 0;
    const store: EventStore<SessionEvent> = {
      withStreamPublicationLease: (stream, task) =>
        backing.withStreamPublicationLease!(stream, task),
      async append(stream, records) {
        appendCount += 1;
        if (appendCount === 2) {
          throw new Error('injected receipt append failure');
        }
        return backing.append(stream, records);
      },
      async appendIfTail(stream, expectedTail, records) {
        appendCount += 1;
        if (appendCount === 2) {
          throw new Error('injected receipt append failure');
        }
        return backing.appendIfTail!(stream, expectedTail, records);
      },
      read: (stream, fromSeq) => backing.read(stream, fromSeq),
      segments: (stream) => backing.segments(stream),
      lastSeq: (stream) => backing.lastSeq(stream),
    };
    const firstRegistry = createRegistry();
    const firstListener = vi.fn();
    firstRegistry.events.on(SESSION_EVENT_APPENDED, firstListener);
    const firstLog = openSessionLog({
      store,
      sessionId: 'sess-presentation',
      events: firstRegistry.events,
    });
    const message: SessionEvent = {
      type: 'assistant.message',
      toolCalls: [{ callId: 'call-1', name: TOOL.name }],
    };

    const live = vi.fn();
    await expect(
      appendPresentedAssistantMessage(
        stateOf(firstLog, TOOL, live),
        message,
        message.toolCalls ?? [],
      ),
    ).rejects.toThrow('injected receipt append failure');

    expect(firstListener).not.toHaveBeenCalled();
    expect(live).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'notice', code: MATERIALIZATION_PENDING_NOTICE_CODE }),
    );
    expect(await firstLog.lastSeq()).toBe(2);

    const recoveredRegistry = createRegistry();
    const recoveredListener = vi.fn();
    recoveredRegistry.events.on(SESSION_EVENT_APPENDED, recoveredListener);
    const recoveredLog = openSessionLog({
      store,
      sessionId: 'sess-presentation',
      events: recoveredRegistry.events,
    });

    await expect(
      recoveredLog.append([{ type: 'user.message', text: '不得越过持久 pending' }]),
    ).rejects.toMatchObject({ code: 'PROJECTION_PENDING' });

    const recoveredLive = vi.fn();
    await recoverToolPresentationReceipts(
      stateOf(
        recoveredLog,
        {
          ...TOOL,
          uiPresentation: { title: '升级后的错误名字', tone: 'rose', icon: 'eraser' },
        },
        recoveredLive,
      ),
    );

    expect(recoveredListener).toHaveBeenCalledTimes(1);
    expect(
      recoveredListener.mock.calls[0]?.[0].records.map((record: { seq: number }) => record.seq),
    ).toEqual([1, 2, 3, 4]);
    const receipt = (await recoveredLog.records())
      .map((record) =>
        record.value.type === 'extension'
          ? toolPresentationReceiptOf(record.value.payload)
          : undefined,
      )
      .find((one) => one !== undefined);
    expect(receipt).toMatchObject({
      callId: 'call-1',
      toolName: TOOL.name,
      owner: TOOL.owner,
      uiPresentation: TOOL.uiPresentation,
      targetSeq: 1,
      targetDigest: expect.any(String),
    });
    expect(recoveredLive).toHaveBeenCalledWith(
      expect.objectContaining({ code: MATERIALIZATION_RECOVERED_NOTICE_CODE }),
    );
  });

  it('completed 不能替不完整或冲突的 receipt 集合解封', async () => {
    const store = createLocalEventStore<SessionEvent>({ root });
    const message: SessionEvent = {
      type: 'assistant.message',
      toolCalls: [{ callId: 'call-conflict', name: TOOL.name }],
    };
    const descriptorDigest = digestOf({
      owner: TOOL.owner,
      toolName: TOOL.name,
      uiPresentation: TOOL.uiPresentation,
    });
    await store.append('sess-conflict', [
      message,
      {
        type: 'extension',
        extType: TOOL_PRESENTATION_PENDING_TYPE,
        payload: {
          type: TOOL_PRESENTATION_PENDING_TYPE,
          targetDigest: digestOf(message),
          calls: [
            {
              callId: 'call-conflict',
              toolName: TOOL.name,
              owner: TOOL.owner,
              uiPresentation: TOOL.uiPresentation,
              descriptorDigest,
            },
          ],
        },
      },
      {
        type: 'extension',
        extType: TOOL_PRESENTATION_RECEIPT_TYPE,
        payload: toolPresentationReceiptPayload({
          callId: 'call-conflict',
          toolName: TOOL.name,
          owner: '@topos/plugin-other',
          uiPresentation: TOOL.uiPresentation!,
          descriptorDigest,
          targetSeq: 1,
          targetDigest: digestOf(message),
        }),
      },
      {
        type: 'extension',
        extType: TOOL_PRESENTATION_COMPLETED_TYPE,
        payload: { type: TOOL_PRESENTATION_COMPLETED_TYPE, pendingSeq: 2 },
      },
    ]);
    const log = openSessionLog({ store, sessionId: 'sess-conflict' });

    await expect(
      log.append([{ type: 'user.message', text: '不能被伪 completed 放行' }]),
    ).rejects.toMatchObject({
      code: 'PROJECTION_MATERIALIZATION_CONFLICT',
    });
  });

  it('恢复批次必须紧贴日志尾部，不能越过 pending 后的任何事实', async () => {
    const store = createLocalEventStore<SessionEvent>({ root });
    const message: SessionEvent = {
      type: 'assistant.message',
      toolCalls: [{ callId: 'call-tail', name: TOOL.name }],
    };
    const targetDigest = digestOf(message);
    const descriptorDigest = digestOf({
      owner: TOOL.owner,
      toolName: TOOL.name,
      uiPresentation: TOOL.uiPresentation,
    });
    await store.append('sess-tail', [
      message,
      {
        type: 'extension',
        extType: TOOL_PRESENTATION_PENDING_TYPE,
        payload: {
          type: TOOL_PRESENTATION_PENDING_TYPE,
          targetDigest,
          calls: [
            {
              callId: 'call-tail',
              toolName: TOOL.name,
              owner: TOOL.owner,
              uiPresentation: TOOL.uiPresentation,
              descriptorDigest,
            },
          ],
        },
      },
    ]);
    const initial = await openSessionLog({ store, sessionId: 'sess-tail' }).records();
    await store.append('sess-tail', [{ type: 'user.message', text: '绕过日志直接追加的事实' }]);
    const log = openSessionLog({ store, sessionId: 'sess-tail' });

    await expect(
      log.completeStaged(initial, [
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_RECEIPT_TYPE,
          payload: toolPresentationReceiptPayload({
            callId: 'call-tail',
            toolName: TOOL.name,
            owner: TOOL.owner,
            uiPresentation: TOOL.uiPresentation!,
            descriptorDigest,
            targetSeq: 1,
            targetDigest,
          }),
        },
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_COMPLETED_TYPE,
          payload: { type: TOOL_PRESENTATION_COMPLETED_TYPE, pendingSeq: 2 },
        },
      ]),
    ).rejects.toMatchObject({ code: 'PROJECTION_MATERIALIZATION_CONFLICT' });
  });

  it('两个 SessionLog 并发恢复时只写入与发布一份完成批次', async () => {
    const store = createLocalEventStore<SessionEvent>({ root });
    const message: SessionEvent = {
      type: 'assistant.message',
      toolCalls: [{ callId: 'call-race', name: TOOL.name }],
    };
    const targetDigest = digestOf(message);
    const descriptorDigest = digestOf({
      owner: TOOL.owner,
      toolName: TOOL.name,
      uiPresentation: TOOL.uiPresentation,
    });
    await store.append('sess-race', [
      message,
      {
        type: 'extension',
        extType: TOOL_PRESENTATION_PENDING_TYPE,
        payload: {
          type: TOOL_PRESENTATION_PENDING_TYPE,
          targetDigest,
          calls: [
            {
              callId: 'call-race',
              toolName: TOOL.name,
              owner: TOOL.owner!,
              uiPresentation: TOOL.uiPresentation!,
              descriptorDigest,
            },
          ],
        },
      },
    ]);
    const initial = await openSessionLog({ store, sessionId: 'sess-race' }).records();
    const completion: readonly SessionEvent[] = [
      {
        type: 'extension',
        extType: TOOL_PRESENTATION_RECEIPT_TYPE,
        payload: toolPresentationReceiptPayload({
          callId: 'call-race',
          toolName: TOOL.name,
          owner: TOOL.owner,
          uiPresentation: TOOL.uiPresentation!,
          descriptorDigest,
          targetSeq: 1,
          targetDigest,
        }),
      },
      {
        type: 'extension',
        extType: TOOL_PRESENTATION_COMPLETED_TYPE,
        payload: { type: TOOL_PRESENTATION_COMPLETED_TYPE, pendingSeq: 2 },
      },
    ];
    const firstEvents = createRegistry().events;
    const secondEvents = createRegistry().events;
    const firstPublished = vi.fn();
    const secondPublished = vi.fn();
    firstEvents.on(SESSION_EVENT_APPENDED, firstPublished);
    secondEvents.on(SESSION_EVENT_APPENDED, secondPublished);
    const first = openSessionLog({ store, sessionId: 'sess-race', events: firstEvents });
    const second = openSessionLog({ store, sessionId: 'sess-race', events: secondEvents });

    const results = await Promise.all([
      first.completeStaged(initial, completion),
      second.completeStaged(initial, completion),
    ]);

    expect(results).toEqual([
      { from: 3, to: 4 },
      { from: 3, to: 4 },
    ]);
    expect(firstPublished.mock.calls.length + secondPublished.mock.calls.length).toBe(1);
    expect(await first.lastSeq()).toBe(4);
  });

  it('普通 append 与 staged 首写交错时不得越过 pending', async () => {
    const backing = createLocalEventStore<SessionEvent>({ root });
    let releaseInitial!: () => void;
    let reportInitialStored!: () => void;
    const initialStored = new Promise<void>((resolve) => {
      reportInitialStored = resolve;
    });
    const release = new Promise<void>((resolve) => {
      releaseInitial = resolve;
    });
    const store: EventStore<SessionEvent> = {
      withStreamPublicationLease: (stream, task) =>
        backing.withStreamPublicationLease!(stream, task),
      append: (stream, records) => backing.append(stream, records),
      async appendIfTail(stream, tail, records) {
        const range = await backing.appendIfTail!(stream, tail, records);
        if (
          records.some(
            (event) =>
              event.type === 'extension' && event.extType === TOOL_PRESENTATION_PENDING_TYPE,
          )
        ) {
          reportInitialStored();
          await release;
        }
        return range;
      },
      read: (stream, fromSeq) => backing.read(stream, fromSeq),
      segments: (stream) => backing.segments(stream),
      lastSeq: (stream) => backing.lastSeq(stream),
    };
    const staged = openSessionLog({ store, sessionId: 'sess-interleave' });
    const ordinary = openSessionLog({ store, sessionId: 'sess-interleave' });
    const message: SessionEvent = {
      type: 'assistant.message',
      toolCalls: [{ callId: 'call-interleave', name: TOOL.name }],
    };
    const stagedWrite = appendPresentedAssistantMessage(
      stateOf(staged),
      message,
      message.toolCalls ?? [],
    );
    await initialStored;

    const ordinaryWrite = ordinary.append([{ type: 'user.message', text: '不得越过' }]);
    releaseInitial();
    await stagedWrite;
    await expect(ordinaryWrite).resolves.toEqual({ from: 5, to: 5 });
    expect((await ordinary.records()).map((record) => record.seq)).toEqual([1, 2, 3, 4, 5]);
  });

  it('已完成批次按相同规范顺序重试时返回原 range 且不重发', async () => {
    const store = createLocalEventStore<SessionEvent>({ root });
    const registry = createRegistry();
    const published = vi.fn();
    registry.events.on(SESSION_EVENT_APPENDED, published);
    const log = openSessionLog({ store, sessionId: 'sess-idempotent', events: registry.events });
    const message: SessionEvent = {
      type: 'assistant.message',
      toolCalls: [{ callId: 'call-idempotent', name: TOOL.name }],
    };
    const targetDigest = digestOf(message);
    const descriptorDigest = digestOf({
      owner: TOOL.owner,
      toolName: TOOL.name,
      uiPresentation: TOOL.uiPresentation,
    });
    await store.append('sess-idempotent', [
      message,
      {
        type: 'extension',
        extType: TOOL_PRESENTATION_PENDING_TYPE,
        payload: {
          type: TOOL_PRESENTATION_PENDING_TYPE,
          targetDigest,
          calls: [
            {
              callId: 'call-idempotent',
              toolName: TOOL.name,
              owner: TOOL.owner!,
              uiPresentation: TOOL.uiPresentation!,
              descriptorDigest,
            },
          ],
        },
      },
    ]);
    const initial = await log.records();
    const completion: readonly SessionEvent[] = [
      {
        type: 'extension',
        extType: TOOL_PRESENTATION_RECEIPT_TYPE,
        payload: toolPresentationReceiptPayload({
          callId: 'call-idempotent',
          toolName: TOOL.name,
          owner: TOOL.owner,
          uiPresentation: TOOL.uiPresentation!,
          descriptorDigest,
          targetSeq: 1,
          targetDigest,
        }),
      },
      {
        type: 'extension',
        extType: TOOL_PRESENTATION_COMPLETED_TYPE,
        payload: { type: TOOL_PRESENTATION_COMPLETED_TYPE, pendingSeq: 2 },
      },
    ];

    await expect(log.completeStaged(initial, completion)).resolves.toEqual({ from: 3, to: 4 });
    await expect(log.completeStaged(initial, completion)).resolves.toEqual({ from: 3, to: 4 });
    expect(published).toHaveBeenCalledTimes(1);
    await expect(log.completeStaged(initial, [...completion].reverse())).rejects.toMatchObject({
      code: 'PROJECTION_MATERIALIZATION_CONFLICT',
    });
    await expect(log.completeStaged(initial, [])).rejects.toMatchObject({
      code: 'PROJECTION_MATERIALIZATION_CONFLICT',
    });
    await expect(log.completeStaged(initial, completion.slice(0, 1))).rejects.toMatchObject({
      code: 'PROJECTION_MATERIALIZATION_CONFLICT',
    });
  });

  it('两个 SessionLog 的发布由 EventStore 同流租约串行化，不能出现后写先发', async () => {
    const records: { seq: number; value: SessionEvent }[] = [];
    let tail = 0;
    let leaseTail = Promise.resolve();
    let leaseRequestCount = 0;
    let appendCount = 0;
    let reportSecondRequested!: () => void;
    const secondRequested = new Promise<void>((resolve) => {
      reportSecondRequested = resolve;
    });
    const store: EventStore<SessionEvent> = {
      append: async (_stream, batch) => {
        const from = tail + 1;
        batch.forEach((value) => records.push({ seq: ++tail, value }));
        return { from, to: tail };
      },
      appendIfTail: async (_stream, expectedTail, batch) => {
        appendCount += 1;
        if (expectedTail !== tail) {
          throw new Error('WRITE_CONFLICT');
        }
        if (appendCount === 2) {
          reportSecondRequested();
        }
        const from = tail + 1;
        batch.forEach((value) => records.push({ seq: ++tail, value }));
        return { from, to: tail };
      },
      withStreamPublicationLease: async (_stream, task) => {
        leaseRequestCount += 1;
        if (leaseRequestCount === 2) {
          reportSecondRequested();
        }
        const previous = leaseTail;
        let release!: () => void;
        leaseTail = new Promise<void>((resolve) => {
          release = resolve;
        });
        await previous;
        try {
          return await task();
        } finally {
          release();
        }
      },
      async *read(_stream, fromSeq = 0) {
        yield* records.filter((record) => record.seq > fromSeq);
      },
      segments: async () => [],
      lastSeq: async () => tail,
    };
    let releaseFirst!: () => void;
    const holdFirst = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let reportFirstPublishing!: () => void;
    const firstPublishing = new Promise<void>((resolve) => {
      reportFirstPublishing = resolve;
    });
    const published: number[][] = [];
    const firstEvents = createRegistry().events;
    firstEvents.on(SESSION_EVENT_APPENDED, async ({ records: batch }) => {
      published.push(batch.map((record) => record.seq));
      reportFirstPublishing();
      await holdFirst;
    });
    const secondEvents = createRegistry().events;
    secondEvents.on(SESSION_EVENT_APPENDED, ({ records: batch }) => {
      published.push(batch.map((record) => record.seq));
    });
    const first = openSessionLog({ store, sessionId: 'sess-order', events: firstEvents });
    const second = openSessionLog({ store, sessionId: 'sess-order', events: secondEvents });

    const firstWrite = first.append([{ type: 'user.message', text: '一' }]);
    await firstPublishing;
    const secondWrite = second.append([{ type: 'user.message', text: '二' }]);
    await secondRequested;
    await Promise.resolve();
    await Promise.resolve();

    expect(published).toEqual([[1]]);
    releaseFirst();
    await Promise.all([firstWrite, secondWrite]);
    expect(published).toEqual([[1], [2]]);
  });

  it('完成后追加同一 receipt 身份的异字节内容必须报冲突且不投影', async () => {
    const store = createLocalEventStore<SessionEvent>({ root });
    const log = openSessionLog({ store, sessionId: 'sess-late-conflict' });
    const message: SessionEvent = {
      type: 'assistant.message',
      toolCalls: [{ callId: 'call-late', name: TOOL.name }],
    };
    await appendPresentedAssistantMessage(stateOf(log), message, message.toolCalls ?? []);
    const records = await log.records();
    const receipt = records
      .map((record) =>
        record.value.type === 'extension'
          ? toolPresentationReceiptOf(record.value.payload)
          : undefined,
      )
      .find((one) => one !== undefined)!;
    await store.append('sess-late-conflict', [
      {
        type: 'extension',
        extType: TOOL_PRESENTATION_RECEIPT_TYPE,
        payload: toolPresentationReceiptPayload({
          ...receipt,
          uiPresentation: { ...receipt.uiPresentation, title: '伪造的后置标题' },
        }),
      },
    ]);

    await expect(log.append([{ type: 'user.message', text: '不得继续' }])).rejects.toMatchObject({
      code: 'PROJECTION_MATERIALIZATION_CONFLICT',
    });
    const conflictingRecords = await log.records();
    expect(inspectPresentationMaterialization(conflictingRecords).conflicts).toContain(
      'receipt-identity:1\u0000call-late',
    );
    const replayed = replayEvents(conflictingRecords);
    expect(
      replayed.some(
        (event) =>
          event.type === 'notice' && event.code === 'topos.replay.materialization-conflict',
      ),
    ).toBe(true);
    expect(
      replayed.some(
        (event) =>
          event.type === '$unknown' && event.unknownType === TOOL_PRESENTATION_RECEIPT_TYPE,
      ),
    ).toBe(false);
  });
});
