import { describe, expect, it, vi } from 'vitest';

import type { ModelProjectionV1, UiPresentationV1 } from '@/protocol/projection-materialization';
import { deriveMessages, maskBoundaryOf } from '@/session/derive';
import { registerModelVisibleEvent } from '@/session/model-visible';
import { replayEvents } from '@/session/replay';
import { rebaseForkRecords } from '@/session/fork-rebase';
import type { ExtensionEvent, SessionEvent } from '@/session/types';
import type { StoredRecord } from '@/store/types';

const EVENT_TYPE = 'fixture.materialized-message';
const SESSION_ID = 'session-1';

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

  it('derive 与 replay 均以内联判定为准，live projector 既不能覆盖也不能补尾', () => {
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
    const target: ExtensionEvent = {
      type: 'extension',
      extType: EVENT_TYPE,
      payload: { text: '日志正文' },
      modelProjection: projection,
      uiPresentation: presentation,
    };
    const off = registerModelVisibleEvent<ExtensionEvent>(EVENT_TYPE, () => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: '当前 generation 的错误正文' }],
    }));
    const projectExtension = vi.fn(() => [
      { type: 'notice' as const, level: 'info' as const, message: 'live fallback' },
    ]);
    try {
      const history = deriveMessages(SESSION_ID, recorded([target]));
      const replay = replayEvents(recorded([target]), { projectExtension });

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

  it('fork 重绑内联 replace 边界，父子模型历史与遮蔽边界保持等价', () => {
    const target: ExtensionEvent = {
      type: 'extension',
      extType: EVENT_TYPE,
      payload: { text: 'summary' },
      modelProjection: {
        version: 1,
        kind: 'operation',
        operation: {
          kind: 'replace',
          role: 'user',
          replacesThroughSeq: 1,
          content: [{ kind: 'text', text: 'summary' }],
        },
      },
      uiPresentation: { version: 1, kind: 'none' },
    };
    const parent: readonly StoredRecord<SessionEvent>[] = [
      { seq: 1, value: { type: 'user.message', text: 'old' } },
      { seq: 4, value: target },
    ];
    const childEvents = rebaseForkRecords(parent, 2);
    const child = childEvents.map((value, index) => ({ seq: index + 2, value }));
    const rebased = child[1]?.value as ExtensionEvent;

    expect(
      (rebased.modelProjection as { operation: { replacesThroughSeq: number } }).operation
        .replacesThroughSeq,
    ).toBe(2);
    expect(deriveMessages(SESSION_ID, parent).messages.map((message) => message.content)).toEqual(
      deriveMessages('child-session', child).messages.map((message) => message.content),
    );
    expect(maskBoundaryOf(parent)).toBe(1);
    expect(maskBoundaryOf(child)).toBe(2);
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
    expect(replayEvents(recorded([target]), { projectExtension })).not.toContainEqual(
      expect.objectContaining({ message: '不应出现' }),
    );
    expect(projectExtension).not.toHaveBeenCalled();
  });
});
