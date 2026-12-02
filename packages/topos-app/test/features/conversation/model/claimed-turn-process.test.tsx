/**
 * 按轮认领的一轮在转录里与主模型的一轮同构：平台用同一个轮次标识发的运行开始、结束帧，把
 * 认领者交来的工具过程归进这一轮，收场后折成「耗时 · 处理记录」。只断言结构属性，不断言文案。
 */
import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createServerJournal, type AgentEvent } from '@topos/core/protocol';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

afterEach(cleanup);

const RUN = 'turn-1';
// 与既有转录用例同一组工具帧形状（`r29-process.test.tsx`）。
const process = [
  { type: 'tool.started', callId: 'tool-1', name: 'test-tool', args: { value: 7 } },
  {
    type: 'tool.finished',
    callId: 'tool-1',
    name: 'test-tool',
    durationMs: 2,
    result: { ok: true, content: 'test-output' },
  },
  { type: 'message.delta', channel: 'answer', text: '测试回复', messageId: 'answer' },
] as unknown as readonly AgentEvent[];

function mount(finished: boolean) {
  const journal = createServerJournal({ runId: RUN });
  const events: AgentEvent[] = [
    { type: 'run.started', runId: RUN, sessionId: 's1' },
    ...process,
    ...(finished
      ? [
          {
            type: 'run.finished',
            status: 'ok',
            usage: {
              inputTokens: 0,
              outputTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              turns: 0,
              wallMs: 1500,
            },
          } as AgentEvent,
        ]
      : []),
  ];
  const transcript = events
    .map((event) => journal.event(event))
    .reduce(applyFrame, emptyTranscript());
  return render(
    <TranscriptPane
      transcript={transcript}
      session={{ sessionId: 's1', workspaceId: 'w1', phase: 'idle', pendingRequests: [] }}
      onOpenFile={() => {}}
    />,
  );
}

it('收场后这一轮带耗时，工具过程折进处理记录', () => {
  const view = mount(true);
  const summary = view.container.querySelector('[data-turn-process-summary]');
  expect(summary?.getAttribute('data-process-count')).toBe('1');
  expect(view.container.querySelector('[data-assistant-duration="1500"]')).not.toBeNull();
});

it('没有运行结束帧时不编耗时', () => {
  const view = mount(false);
  expect(view.container.querySelector('[data-assistant-duration]')).toBeNull();
});
