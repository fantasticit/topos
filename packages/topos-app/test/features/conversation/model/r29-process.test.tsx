import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { pluginEventType } from '@topos/plugin-contract';
import { createServerJournal, unknownAgentEvent } from '@topos/core/protocol';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
afterEach(cleanup);
function mount(withTool: boolean) {
  const journal = createServerJournal({ runId: 'test-run' });
  const speech = (text: string, done: boolean) =>
    unknownAgentEvent(pluginEventType('@fixture/runtime', 'speech'), {
      type: pluginEventType('@fixture/runtime', 'speech'),
      speech: {
        messageId: 'answer',
        text,
        done,
        replace: true,
        speaker: { name: '测试运行时' },
        ...(done ? { status: 'completed' } : {}),
      },
    });
  const footer = unknownAgentEvent(pluginEventType('@fixture/runtime', 'footer'), {
    type: pluginEventType('@fixture/runtime', 'footer'),
    display: {
      title: '测试用量',
      placement: 'footer',
      key: 'test-footer',
      blocks: [{ kind: 'text', text: '测试用量内容' }],
    },
  });
  const tool = [
    { type: 'tool.started', callId: 'tool-1', name: 'test-tool', args: { value: 7 } },
    {
      type: 'tool.finished',
      callId: 'tool-1',
      name: 'test-tool',
      durationMs: 2,
      result: { ok: true, content: 'test-output' },
    },
  ];
  const events = [speech('', false), ...(withTool ? tool : []), footer, speech('测试回复', true)];
  const transcript = events
    .map((event) => journal.event(event as never))
    .reduce(applyFrame, emptyTranscript());
  return render(
    <TranscriptPane
      transcript={transcript}
      session={{ sessionId: 's1', workspaceId: 'w1', phase: 'idle', pendingRequests: [] }}
      onOpenFile={() => {}}
    />,
  );
}
it('纯回复与脚注不伪造过程入口', () => {
  const view = mount(false);
  expect(view.container.querySelector('[data-turn-process-summary]')).toBeNull();
});
it('真实工具进入过程区，脚注不计入过程数量', () => {
  const view = mount(true);
  const summary = view.container.querySelector('[data-turn-process-summary]')!;
  expect(summary.getAttribute('data-process-count')).toBe('1');
  // 缺省展开到动作档（U02）；头部开关收起整段，再点展开。
  const toolInRail = () =>
    view.container.querySelector('[data-turn-process-content] [data-row="tool"]');
  expect(toolInRail()).not.toBeNull();
  fireEvent.click(summary);
  expect(toolInRail()).toBeNull();
  fireEvent.click(summary);
  expect(toolInRail()).not.toBeNull();
});

it('旧封存脚注回放及随后同键纠正不留空过程，原轮次归属不改变', async () => {
  const { replayEvents } = await import('@topos/core');
  const type = pluginEventType('@fixture/runtime', 'footer');
  const speechType = pluginEventType('@fixture/runtime', 'speech');
  const old = unknownAgentEvent(type, {
    type,
    display: {
      title: '测试用量',
      key: 'turn:i1',
      instance: {
        surface: 'test-footer',
        payload: { sessionId: 's1', taskId: 't1', instructionId: 'i1' },
      },
    },
  });
  const corrected = unknownAgentEvent(type, {
    type,
    display: {
      title: '测试用量',
      key: 'turn:i1',
      placement: 'footer',
      instance: {
        surface: 'test-footer',
        payload: { sessionId: 's1', workspaceId: 'w1', taskId: 't1', instructionId: 'i1' },
      },
    },
  });
  const answer = unknownAgentEvent(speechType, {
    type: speechType,
    speech: {
      messageId: 'answer',
      text: '测试正文',
      done: true,
      speaker: { name: '测试运行时' },
      status: 'completed',
    },
  });
  const rows = [old, answer, corrected].map((event, index) => ({
    seq: index + 1,
    value: {
      type: 'extension',
      extType: pluginEventType('@fixture/runtime', 'presentation'),
      at: index,
      payload: {},
      modelProjection: { version: 1, kind: 'none' },
      uiPresentation: { version: 1, kind: 'agent-events', runId: 'old-run', events: [event] },
    },
  }));
  const journal = createServerJournal({ runId: 'replay' });
  const transcript = replayEvents(rows as never, { preserveRunScope: true })
    .map((event) => journal.event(event))
    .reduce(applyFrame, emptyTranscript());
  expect(transcript.rows.filter((row) => row.kind === 'view')).toHaveLength(1);
  expect(transcript.rows.find((row) => row.kind === 'view')?.runId).toBe('old-run');
  const view = render(
    <TranscriptPane
      transcript={transcript}
      session={{ sessionId: 's1', workspaceId: 'w1', phase: 'idle', pendingRequests: [] }}
    />,
  );
  expect(view.container.querySelector('[data-turn-process-summary]')).toBeNull();
});
