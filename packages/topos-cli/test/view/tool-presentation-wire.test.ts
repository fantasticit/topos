import { createHash } from 'node:crypto';

import {
  replayEvents,
  toolPresentationReceiptEvent,
  toolPresentationReceiptPayload,
  type AgentEvent,
  type ServerFrame,
  type SessionEvent,
  type StoredRecord,
} from '@topos/core';
import { describe, expect, it } from 'vitest';

import { EMPTY_TRANSCRIPT, createLedger, reduceAll } from '@/render/model.js';
import type { FrozenTool, ViewEvent } from '@/render/types.js';
import { translateEvent } from '@/view/translate.js';
import { createSessionView } from '@/view/session-view.js';

const RUN_ID = 'synthetic-run';
const CALL_ID = 'synthetic-call';
const TOOL_NAME = 'synthetic.tool';
const OWNER = 'synthetic.owner';
const IDENTITY = { title: 'Synthetic title', tone: 'neutral', icon: 'spark' };
/** 规格选的字段刻意不在通用短字段表里：通用摘要会挑 `query`，规格挑 `alpha`。 */
const SPEC_IDENTITY = {
  ...IDENTITY,
  summary: { from: 'input' as const, fields: ['alpha'] as [string, ...string[]] },
};
const SPEC_INPUT = { query: 'generic query', alpha: 'owner subject' };

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, nested]) => nested !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => [key, canonical(nested)]),
  );
}

function digest(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}

function translated(events: readonly AgentEvent[], runId?: string): readonly ViewEvent[] {
  return events.flatMap((event) => {
    const view = translateEvent(event, runId === undefined ? {} : { runId });
    return view === undefined ? [] : [view];
  });
}

function liveTranslated(events: readonly AgentEvent[]): readonly ViewEvent[] {
  const view = createSessionView();
  return events.flatMap((event, index) =>
    view.ingest({
      v: 2,
      runId: RUN_ID,
      seq: index + 1,
      ts: index,
      kind: 'event',
      event,
    } satisfies ServerFrame),
  );
}

function frozenTool(events: readonly ViewEvent[]): FrozenTool {
  const state = reduceAll(EMPTY_TRANSCRIPT, events, createLedger());
  const tool = state.frozen.find((entry) => entry.body.kind === 'tool')?.body;
  if (tool?.kind !== 'tool') {
    throw new Error('测试夹具未产生工具行。');
  }
  return tool;
}

function replayRecords(
  identity: typeof IDENTITY | typeof SPEC_IDENTITY = IDENTITY,
  input: unknown = { query: 'safe summary' },
): readonly StoredRecord<SessionEvent>[] {
  const assistant: SessionEvent = {
    type: 'assistant.message',
    toolCalls: [{ callId: CALL_ID, name: TOOL_NAME, input }],
  };
  const targetDigest = digest(assistant);
  const descriptorDigest = digest({ owner: OWNER, toolName: TOOL_NAME, uiPresentation: identity });
  const values: readonly SessionEvent[] = [
    { type: 'session.started', sessionId: 'session' },
    assistant,
    {
      type: 'extension',
      extType: 'topos.presentation.pending',
      payload: {
        type: 'topos.presentation.pending',
        targetDigest,
        calls: [
          {
            callId: CALL_ID,
            toolName: TOOL_NAME,
            owner: OWNER,
            uiPresentation: identity,
            descriptorDigest,
          },
        ],
      },
    },
    {
      type: 'extension',
      extType: 'topos.presentation.materialized',
      payload: toolPresentationReceiptPayload({
        callId: CALL_ID,
        toolName: TOOL_NAME,
        owner: OWNER,
        uiPresentation: identity,
        descriptorDigest,
        targetSeq: 2,
        targetDigest,
      }),
    },
    {
      type: 'extension',
      extType: 'topos.presentation.completed',
      payload: { type: 'topos.presentation.completed', pendingSeq: 3 },
    },
    { type: 'tool.result', callId: CALL_ID, name: TOOL_NAME, output: 'done' },
  ];
  return values.map((value, index) => ({ seq: index + 1, value }));
}

describe('CLI 通用工具展示回执 Wire', () => {
  it('实时帧的 runId 是权威，回执内层归属冲突时拒绝投影', () => {
    const view = createSessionView();
    const events = view.ingest({
      v: 2,
      runId: RUN_ID,
      seq: 1,
      ts: 0,
      kind: 'event',
      event: toolPresentationReceiptEvent({
        runId: 'conflicting-run',
        callId: CALL_ID,
        uiPresentation: IDENTITY,
      }),
    });

    expect(events).toEqual([]);
  });

  it('实时与持久回放用同一回执更新同一工具行，元数据不新增通知行', () => {
    const liveEvents: readonly AgentEvent[] = [
      { type: 'run.started', runId: RUN_ID, sessionId: 'session' },
      {
        type: 'tool.pending',
        callId: CALL_ID,
        name: TOOL_NAME,
        bytes: 18,
      },
      toolPresentationReceiptEvent({ callId: CALL_ID, uiPresentation: IDENTITY }),
      {
        type: 'tool.started',
        callId: CALL_ID,
        name: TOOL_NAME,
        kind: 'other',
        input: { query: 'safe summary' },
      },
      { type: 'tool.finished', callId: CALL_ID, name: TOOL_NAME, kind: 'other', status: 'ok' },
    ];
    const live = liveTranslated(liveEvents);
    const replay = translated(replayEvents(replayRecords()));
    const beforeFinish = reduceAll(EMPTY_TRANSCRIPT, live.slice(0, -1), createLedger());
    const liveTool = frozenTool(live);
    const replayTool = frozenTool(replay);

    expect({ name: replayTool.name, detail: replayTool.detail }).toEqual({
      name: liveTool.name,
      detail: liveTool.detail,
    });
    expect(replayTool).toMatchObject({ name: IDENTITY.title, detail: 'safe summary' });
    expect(beforeFinish.activeTools).toMatchObject([{ name: IDENTITY.title }]);
    expect(replay).not.toContainEqual(
      expect.objectContaining({ kind: 'note', code: 'topos.presentation.materialized' }),
    );
  });

  it('没有回执时保留与 owner/tool 名无关的通用安全摘要', () => {
    const events = translated(
      [
        { type: 'run.started', runId: RUN_ID, sessionId: 'session' },
        {
          type: 'tool.started',
          callId: CALL_ID,
          name: TOOL_NAME,
          kind: 'other',
          input: { query: 'generic query', content: 'must not leak' },
        },
        { type: 'tool.finished', callId: CALL_ID, name: TOOL_NAME, kind: 'other', status: 'ok' },
      ],
      RUN_ID,
    );

    expect(frozenTool(events)).toMatchObject({ name: TOOL_NAME, detail: 'generic query' });
  });

  describe('回执里的摘要规格', () => {
    const started: AgentEvent = {
      type: 'tool.started',
      callId: CALL_ID,
      name: TOOL_NAME,
      kind: 'other',
      input: SPEC_INPUT,
    };
    const finished: AgentEvent = {
      type: 'tool.finished',
      callId: CALL_ID,
      name: TOOL_NAME,
      kind: 'other',
      status: 'ok',
    };
    const receipt = toolPresentationReceiptEvent({
      callId: CALL_ID,
      uiPresentation: SPEC_IDENTITY,
    });
    const runStarted: AgentEvent = { type: 'run.started', runId: RUN_ID, sessionId: 'session' };

    it('回执先到（入参未到）：入参一到就按规格出摘要', () => {
      const pending: AgentEvent = {
        type: 'tool.pending',
        callId: CALL_ID,
        name: TOOL_NAME,
        bytes: 9,
      };
      const live = liveTranslated([runStarted, pending, receipt, started, finished]);

      expect(frozenTool(live)).toMatchObject({ name: IDENTITY.title, detail: 'owner subject' });
    });

    it('入参先到：回执晚到时活跃行与收尾行都改用规格摘要', () => {
      const live = liveTranslated([runStarted, started, receipt, finished]);
      const active = reduceAll(EMPTY_TRANSCRIPT, live.slice(0, -1), createLedger());

      expect(active.activeTools).toMatchObject([{ detail: 'owner subject' }]);
      expect(frozenTool(live)).toMatchObject({ detail: 'owner subject' });
    });

    it('持久回放从封存回执里的规格重算，与实时一致', () => {
      const replay = translated(replayEvents(replayRecords(SPEC_IDENTITY, SPEC_INPUT)));

      expect(frozenTool(replay)).toMatchObject({ name: IDENTITY.title, detail: 'owner subject' });
    });

    it('规格字段缺席时不出摘要，不回落到通用摘要', () => {
      const live = liveTranslated([
        runStarted,
        { ...started, input: { query: 'generic query' } } as AgentEvent,
        receipt,
        finished,
      ]);

      expect(frozenTool(live).detail).toBeUndefined();
    });
  });
});
