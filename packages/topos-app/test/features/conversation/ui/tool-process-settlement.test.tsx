import { emptyUsage, type AgentEvent } from '@topos/core/protocol';
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';

import type { UiSession } from '@/features/conversation/model/session.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

afterEach(cleanup);

const TOOL = 'extension_operation';
const SESSION: UiSession = {
  sessionId: 'session',
  workspaceId: 'workspace',
  phase: 'running',
  pendingRequests: [],
};
const SUCCESS: AgentEvent = {
  type: 'run.finished',
  status: 'ok',
  usage: { ...emptyUsage(), wallMs: 100 },
};

function fold(events: readonly AgentEvent[], runId = 'run') {
  return events.reduce(
    (state, event, index) =>
      applyFrame(state, { kind: 'event', event, runId, seq: index + 1, v: 2, ts: 100 }),
    emptyTranscript(),
  );
}

function pending(callId: string): AgentEvent {
  return { type: 'tool.pending', callId, name: TOOL, bytes: 0 };
}

const RESULT_EVENTS: readonly AgentEvent[] = [
  pending('executed'),
  { type: 'tool.started', callId: 'executed', name: TOOL, kind: 'other', input: {} },
  { type: 'tool.finished', callId: 'executed', name: TOOL, kind: 'other', status: 'ok' },
  { type: 'message.delta', channel: 'answer', text: '核对完成' },
  { type: 'message.end', channel: 'answer' },
];

it('重试遗留的入参进度不阻止未知工具归档，也不会被迟到帧恢复', async () => {
  const events = [pending('abandoned'), ...RESULT_EVENTS];
  const { container, rerender } = render(
    <TranscriptPane transcript={fold(events)} session={SESSION} />,
  );
  const toggle = () => container.querySelector<HTMLElement>('[data-turn-process-summary]');
  expect(toggle()).toBeNull();
  expect(container.querySelector('[data-call-id="abandoned"]')).not.toBeNull();
  rerender(
    <TranscriptPane
      transcript={fold([...events, SUCCESS, pending('late'), pending('executed')])}
      session={{ ...SESSION, phase: 'idle' }}
    />,
  );
  expect(toggle()?.getAttribute('aria-expanded')).toBe('false');
  expect(container.querySelector('[data-row="tool"]')).toBeNull();
  expect(container.querySelector('[data-row="text"]')).not.toBeNull();
  await userEvent.click(toggle()!);
  expect(
    Array.from(container.querySelectorAll('[data-turn-process-content] [data-row="tool"]'), (row) =>
      row.getAttribute('data-call-id'),
    ),
  ).toEqual(['executed']);
});

it('一轮的结算不会隐藏其他运行的入参进度', () => {
  const completed = fold([...RESULT_EVENTS, SUCCESS]);
  const active = applyFrame(completed, {
    kind: 'event',
    event: pending('next-call'),
    runId: 'next',
    seq: 1,
    v: 2,
    ts: 101,
  });
  const { container } = render(<TranscriptPane transcript={active} session={SESSION} />);
  const turns = container.querySelectorAll('[data-turn-owner="host"]');
  expect(turns).toHaveLength(2);
  expect(turns[0]?.querySelector('[data-turn-process-summary]')).toBeInstanceOf(HTMLElement);
  expect(turns[1]?.querySelector('[data-call-id="next-call"]')).toBeInstanceOf(HTMLElement);
  expect(turns[1]?.querySelector('[data-turn-process-summary]')).toBeNull();
});

it.each(['error', 'interrupted'] as const)('非成功结局保留实际调用：%s', (status) => {
  const { container } = render(
    <TranscriptPane
      transcript={fold([pending('abandoned'), ...RESULT_EVENTS, { ...SUCCESS, status }])}
      session={{ ...SESSION, phase: 'idle' }}
    />,
  );
  expect(container.querySelector('[data-turn-process-summary]')).toBeNull();
  expect(container.querySelector('[data-call-id="abandoned"]')).toBeNull();
  expect(container.querySelector('[data-call-id="executed"]')).not.toBeNull();
});
