import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toolPresentationReceiptEvent, type ServerFrame } from '@topos/core/protocol';
import { afterEach, expect, it } from 'vitest';

import { applyEnvelope, emptyLive, upsertSession } from '@/app/composition/live-state.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

afterEach(cleanup);

const SESSION_ID = 's1';
const CALL_ID = 'c1';
const TOOL_NAME = 'synthetic_action';

function eventFrame(seq: number, event: unknown): ServerFrame {
  return { v: 2, runId: 'r1', seq, ts: seq, kind: 'event', event } as ServerFrame;
}

it('宿主移除待处理请求后，有自定义呈现的工具进入成功轮次的顶部摘要', async () => {
  const initial = upsertSession(emptyLive(), {
    sessionId: SESSION_ID,
    workspaceId: 'w1',
    phase: 'running',
    pendingRequests: [],
  });
  const tool = { callId: CALL_ID, name: TOOL_NAME, kind: 'other' };
  const waiting = [
    eventFrame(1, { type: 'tool.started', ...tool }),
    eventFrame(
      2,
      toolPresentationReceiptEvent({
        callId: CALL_ID,
        uiPresentation: { title: '合成动作', icon: 'puzzle', tone: 'cyan' },
      }),
    ),
    {
      v: 2,
      runId: 'r1',
      seq: 3,
      ts: 3,
      kind: 'request',
      id: 'q1',
      request: {
        type: 'permission',
        callId: CALL_ID,
        toolName: TOOL_NAME,
        violation: { kind: 'host.tool', tool: TOOL_NAME },
      },
    } satisfies ServerFrame,
  ].reduce(
    (state, frame) => applyEnvelope(state, { type: 'frame', sessionId: SESSION_ID, frame }),
    initial,
  );
  const pane = (state: typeof waiting) => (
    <TranscriptPane transcript={state.transcripts[SESSION_ID]!} session={state.sessions[0]!} />
  );
  const { container, rerender } = render(pane(waiting));
  expect(container.querySelector('[data-turn-process-summary]')).toBeNull();
  expect(container.querySelector('[data-row="tool"]')).not.toBeNull();
  expect(container.querySelector('[data-request="q1"]')).not.toBeNull();

  const finished = [
    eventFrame(4, { type: 'tool.finished', ...tool, status: 'ok' }),
    eventFrame(5, { type: 'message.delta', channel: 'answer', text: '最终答复' }),
    eventFrame(6, { type: 'run.finished', status: 'ok', usage: { wallMs: 1_000 } }),
  ].reduce(
    (state, frame) => applyEnvelope(state, { type: 'frame', sessionId: SESSION_ID, frame }),
    waiting,
  );
  rerender(pane(finished));
  expect(container.querySelector('[data-turn-process-summary]')).toBeNull();

  // 另一个客户端处理了请求，本窗口只收到宿主的待处理名单，没有本地作答回执。
  rerender(
    pane(
      applyEnvelope(finished, {
        type: 'status',
        sessionId: SESSION_ID,
        phase: 'idle',
        pending: [],
      }),
    ),
  );
  const summary = container.querySelector<HTMLElement>('[data-turn-process-summary]');
  const answer = container.querySelector('[data-row="text"][data-role="assistant"]');
  expect(summary).not.toBeNull();
  expect(answer).not.toBeNull();
  expect(summary!.compareDocumentPosition(answer!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(container.querySelector('[data-row="tool"]')).toBeNull();
  expect(container.querySelector('[data-request="q1"]')).not.toBeNull();

  await userEvent.click(summary!);
  const process = container.querySelector('[data-turn-process-content]');
  expect(process?.querySelectorAll('[data-row="tool"]')).toHaveLength(1);
  expect(process?.querySelector('[data-request="q1"]')).toBeNull();
});
