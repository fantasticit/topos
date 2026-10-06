import { describe, expect, it, vi } from 'vitest';

import {
  MODEL_PROJECTION_RECEIPT_TYPE,
  UI_PRESENTATION_RECEIPT_TYPE,
  type ModelProjectionV1,
  type UiPresentationV1,
} from '@/protocol/projection-materialization';
import { deriveMessages, maskBoundaryOf } from '@/session/derive';
import { registerModelVisibleEvent } from '@/session/model-visible';
import { canonicalSessionEventDigest } from '@/session/projection-materialization';
import { replayEvents } from '@/session/replay';
import { rebaseForkRecords } from '@/session/fork-rebase';
import type { ExtensionEvent, SessionEvent } from '@/session/types';
import type { StoredRecord } from '@/store/types';

const EVENT_TYPE = 'fixture.materialized-message';
const SESSION_ID = 'session-1';

function receiptEvents(
  target: ExtensionEvent,
  projection: ModelProjectionV1,
  presentation: UiPresentationV1,
): readonly ExtensionEvent[] {
  const identity = {
    version: 1,
    sessionId: SESSION_ID,
    targetSeq: 1,
    targetEventDigest: canonicalSessionEventDigest(target),
    projectorVersion: '1.0.0',
    compatDigest: `sha256:${'c'.repeat(64)}` as const,
  } as const;
  return [
    {
      type: 'extension',
      extType: MODEL_PROJECTION_RECEIPT_TYPE,
      payload: {
        ...identity,
        type: MODEL_PROJECTION_RECEIPT_TYPE,
        receiptKind: 'model-projection',
        projection,
      },
    },
    {
      type: 'extension',
      extType: UI_PRESENTATION_RECEIPT_TYPE,
      payload: {
        ...identity,
        type: UI_PRESENTATION_RECEIPT_TYPE,
        receiptKind: 'ui-presentation',
        presentation,
      },
    },
  ];
}

function recorded(events: readonly SessionEvent[]): readonly StoredRecord<SessionEvent>[] {
  return events.map((value, index) => ({ seq: index + 1, value }));
}

describe('持久判定的纯记录 Wire', () => {
  it('四种 operation 共用既有 apply 语义，包括 tool transaction 延迟与 slot 清空', () => {
    const event = (extType: string, operation: ModelProjectionV1): ExtensionEvent => ({
      type: 'extension',
      extType,
      payload: {},
      modelProjection: operation,
      uiPresentation: { version: 1, kind: 'none' },
    });
    const records = recorded([
      event('fixture.system', {
        version: 1,
        kind: 'operation',
        operation: { kind: 'system', content: [{ kind: 'text', text: 'system' }] },
      }),
      event('fixture.tool-use', {
        version: 1,
        kind: 'operation',
        operation: {
          kind: 'message',
          role: 'assistant',
          content: [{ kind: 'tool_use', callId: 'call-1', name: 'fixture' }],
        },
      }),
      event('fixture.deferred', {
        version: 1,
        kind: 'operation',
        operation: { kind: 'message', role: 'user', content: [{ kind: 'text', text: 'deferred' }] },
      }),
      event('fixture.tool-result', {
        version: 1,
        kind: 'operation',
        operation: {
          kind: 'message',
          role: 'tool',
          content: [{ kind: 'tool_result', callId: 'call-1', output: 'ok' }],
        },
      }),
      event('fixture.slot-set', {
        version: 1,
        kind: 'operation',
        operation: {
          kind: 'slot',
          slot: 'context',
          role: 'user',
          content: [{ kind: 'text', text: 'temporary' }],
        },
      }),
      event('fixture.slot-clear', {
        version: 1,
        kind: 'operation',
        operation: { kind: 'slot', slot: 'context', role: 'user', content: [] },
      }),
    ]);

    expect(deriveMessages(SESSION_ID, records).messages.map((message) => message.content)).toEqual([
      [{ kind: 'text', text: 'system' }],
      [{ kind: 'tool_use', callId: 'call-1', name: 'fixture' }],
      [{ kind: 'tool_result', callId: 'call-1', output: 'ok' }],
      [{ kind: 'text', text: 'deferred' }],
    ]);
  });

  it('derive 与 replay 均优先 receipt，live projector 既不能覆盖也不能补尾', () => {
    const target: ExtensionEvent = {
      type: 'extension',
      extType: EVENT_TYPE,
      payload: { text: '日志正文' },
    };
    const projection: ModelProjectionV1 = {
      version: 1,
      kind: 'operation',
      operation: {
        kind: 'message',
        role: 'user',
        content: [{ kind: 'text', text: '持久正文' }],
      },
    };
    const presentation: UiPresentationV1 = {
      version: 1,
      kind: 'descriptor',
      descriptor: { title: '持久展示', blocks: [{ kind: 'text', text: '日志正文' }] },
    };
    const records = recorded([target, ...receiptEvents(target, projection, presentation)]);
    const off = registerModelVisibleEvent<ExtensionEvent>(EVENT_TYPE, () => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: '当前 generation 的错误正文' }],
    }));
    const projectExtension = vi.fn(() => [
      { type: 'notice' as const, level: 'info' as const, message: 'live fallback' },
    ]);
    try {
      const history = deriveMessages(SESSION_ID, records, {
        legacyOwnedEventTypes: new Set([EVENT_TYPE]),
      });
      const replay = replayEvents(records, {
        sessionId: SESSION_ID,
        legacyOwnedEventTypes: new Set([EVENT_TYPE]),
        projectExtension,
      });

      expect(history.messages.map((message) => message.content)).toEqual([
        [{ kind: 'text', text: '持久正文' }],
      ]);
      expect(projectExtension).not.toHaveBeenCalled();
      expect(replay.filter((event) => event.type === '$unknown')).toEqual([
        {
          type: '$unknown',
          unknownType: EVENT_TYPE,
          payload: { type: EVENT_TYPE, display: presentation.descriptor },
        },
      ]);
    } finally {
      off();
    }
  });

  it('verified claim 缺 receipt 时 derive/replay 均 pending，live fallback 没有兜底机会', () => {
    const target: ExtensionEvent = {
      type: 'extension',
      extType: EVENT_TYPE,
      payload: { text: '尚未物化' },
    };
    const projectExtension = vi.fn(() => [
      { type: 'notice' as const, level: 'info' as const, message: '不应兜底' },
    ]);
    const claimed = new Set([EVENT_TYPE]);

    expect(() =>
      deriveMessages(SESSION_ID, recorded([target]), { legacyOwnedEventTypes: claimed }),
    ).toThrowError(expect.objectContaining({ code: 'PROJECTION_PENDING' }));
    expect(() =>
      replayEvents(recorded([target]), {
        sessionId: SESSION_ID,
        legacyOwnedEventTypes: claimed,
        projectExtension,
      }),
    ).toThrowError(expect.objectContaining({ code: 'PROJECTION_PENDING' }));
    expect(projectExtension).not.toHaveBeenCalled();
  });

  it('replay 显式 sessionId 优先于日志内 session.started', () => {
    const target: ExtensionEvent = {
      type: 'extension',
      extType: EVENT_TYPE,
      payload: { text: 'recorded' },
    };
    const projection: ModelProjectionV1 = { version: 1, kind: 'none' };
    const presentation: UiPresentationV1 = { version: 1, kind: 'none' };
    const receipts = receiptEvents(target, projection, presentation).map((event) => ({
      ...event,
      payload: {
        ...event.payload,
        targetSeq: 2,
        targetEventDigest: canonicalSessionEventDigest(target),
      },
    }));
    const history = recorded([
      { type: 'session.started', sessionId: 'stale-session' },
      target,
      ...receipts,
    ]);

    expect(() => replayEvents(history, { sessionId: SESSION_ID })).not.toThrow();
    expect(() => replayEvents(history)).toThrowError(
      expect.objectContaining({ code: 'PROJECTION_MATERIALIZATION_CONFLICT' }),
    );
  });

  it('fork 同时重绑两类 receipt 与 replace 边界，父子模型历史保持等价', () => {
    const target: ExtensionEvent = {
      type: 'extension',
      extType: EVENT_TYPE,
      payload: { text: 'summary' },
    };
    const projection: ModelProjectionV1 = {
      version: 1,
      kind: 'operation',
      operation: {
        kind: 'replace',
        role: 'user',
        replacesThroughSeq: 1,
        content: [{ kind: 'text', text: 'summary' }],
      },
    };
    const presentation: UiPresentationV1 = { version: 1, kind: 'none' };
    const parent = [
      { seq: 1, value: { type: 'user.message', text: 'old' } as const },
      { seq: 4, value: target },
      ...receiptEvents(target, projection, presentation).map((value, index) => ({
        seq: index + 5,
        value: {
          ...value,
          payload: { ...value.payload, targetSeq: 4 },
        },
      })),
    ] satisfies readonly StoredRecord<SessionEvent>[];
    const targetDigest = canonicalSessionEventDigest(parent[1]!.value);
    const correctedParent: readonly StoredRecord<SessionEvent>[] = parent.map((record) => {
      if (record.seq < 5 || record.value.type !== 'extension') {
        return record;
      }
      return {
        ...record,
        value: {
          ...record.value,
          payload: { ...record.value.payload, targetEventDigest: targetDigest },
        },
      };
    });
    const childEvents = rebaseForkRecords(correctedParent, 2, { childSessionId: 'child-session' });
    const child = childEvents.map((value, index) => ({ seq: index + 2, value }));
    const childReceipts = child
      .filter(
        (record) =>
          record.value.type === 'extension' &&
          (record.value.extType === MODEL_PROJECTION_RECEIPT_TYPE ||
            record.value.extType === UI_PRESENTATION_RECEIPT_TYPE),
      )
      .map((record) => (record.value as ExtensionEvent).payload);

    expect(childReceipts.map((receipt) => [receipt.sessionId, receipt.targetSeq])).toEqual([
      ['child-session', 3],
      ['child-session', 3],
    ]);
    expect(
      (childReceipts[0]?.projection as { operation: { replacesThroughSeq: number } }).operation
        .replacesThroughSeq,
    ).toBe(2);
    expect(
      deriveMessages(SESSION_ID, correctedParent, {
        legacyOwnedEventTypes: new Set([EVENT_TYPE]),
      }).messages.map((message) => message.content),
    ).toEqual(
      deriveMessages('child-session', child, {
        legacyOwnedEventTypes: new Set([EVENT_TYPE]),
      }).messages.map((message) => message.content),
    );
    expect(maskBoundaryOf(correctedParent, undefined, { sessionId: SESSION_ID })).toBe(1);
    expect(maskBoundaryOf(child, undefined, { sessionId: 'child-session' })).toBe(2);
  });

  it('内联 none 同样是最终判定，live fallback 不得把它改成可见', () => {
    const target: ExtensionEvent = {
      type: 'extension',
      extType: EVENT_TYPE,
      payload: {},
      modelProjection: { version: 1, kind: 'none' },
      uiPresentation: { version: 1, kind: 'none' },
    };
    const projectExtension = vi.fn(() => [
      { type: 'notice' as const, level: 'info' as const, message: '不应出现' },
    ]);

    expect(deriveMessages(SESSION_ID, recorded([target])).messages).toEqual([]);
    expect(
      replayEvents(recorded([target]), { sessionId: SESSION_ID, projectExtension }),
    ).not.toContainEqual(expect.objectContaining({ message: '不应出现' }));
    expect(projectExtension).not.toHaveBeenCalled();
  });
});
