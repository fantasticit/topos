/**
 * **P0-B / B3–B5：按真实生产顺序的脚注与处理记录分离。**
 *
 * `r29-process.test.tsx` 的夹具顺序是「工具在脚注前」，与真实生产顺序相反：运行时在本轮
 * 输入时就先发脚注，工具随后到达。这里按真实顺序（状态占位 → 脚注 → 两个工具 → 正文定稿
 * → 占位收尾）构帧，分别走实时（按运行一份日志簿）与历史回放两条路径，只数 `data-*` 结构：
 * 处理记录计数、处理记录内的工具行与卡片行、全页卡片行。
 */
import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { pluginEventType } from '@topos/plugin-contract';
import { replayEvents } from '@topos/core';
import { createServerJournal, unknownAgentEvent, type AgentEvent } from '@topos/core/protocol';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type { TranscriptState as Transcript } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

afterEach(cleanup);

const SPEECH = pluginEventType('@fixture/runtime', 'speech');
const TURN = pluginEventType('@fixture/runtime', 'turn');
const RUN = 'i1';

function speech(messageId: string, text: string, done: boolean): AgentEvent {
  return unknownAgentEvent(SPEECH, {
    type: SPEECH,
    speech: {
      messageId,
      text,
      done,
      replace: done,
      speaker: { name: '测试运行时' },
      ...(done ? { status: 'completed' } : {}),
    },
  });
}

/** 本轮脚注；`legacy` 为修复前落盘的旧形态：缺位置、缺工作区。 */
function footer(legacy = false): AgentEvent {
  const payload = { sessionId: 's1', taskId: 't1', instructionId: RUN };
  return unknownAgentEvent(TURN, {
    type: TURN,
    display: {
      title: '测试用量',
      key: `turn:${RUN}`,
      ...(legacy ? {} : { placement: 'footer' }),
      instance: {
        surface: 'test-footer',
        payload: legacy ? payload : { ...payload, workspaceId: 'w1' },
      },
    },
  });
}

function started(callId: string): AgentEvent {
  return { type: 'tool.started', callId, kind: 'exec', name: 'test-tool', input: { callId } };
}

function finished(callId: string): AgentEvent {
  return {
    type: 'tool.finished',
    callId,
    kind: 'exec',
    name: 'test-tool',
    status: 'ok',
    durationMs: 1,
  };
}

/** 真实生产顺序：输入时先发状态占位与脚注，再到工具，最后正文定稿与占位收尾。 */
function realOrder(turnFooter: AgentEvent = footer()): AgentEvent[] {
  return [
    speech('state', '', false),
    turnFooter,
    started('c1'),
    finished('c1'),
    started('c2'),
    finished('c2'),
    speech('answer', '测试正文', true),
    speech('state', '', true),
  ];
}

/** 实时：宿主按（会话，运行）一份日志簿，逐帧推送。 */
function live(frames: readonly AgentEvent[]): Transcript {
  const journal = createServerJournal({ runId: RUN });
  return frames.map((frame) => journal.event(frame)).reduce(applyFrame, emptyTranscript());
}

/** 历史回放：每帧一条呈现记录，`preserveRunScope` 保留原运行归属。 */
function replayed(frames: readonly AgentEvent[]): Transcript {
  const rows = frames.map((frame, index) => ({
    seq: index + 1,
    value: {
      type: 'extension',
      extType: pluginEventType('@fixture/runtime', 'presentation'),
      at: index,
      payload: {},
      modelProjection: { version: 1, kind: 'none' },
      uiPresentation: { version: 1, kind: 'agent-events', runId: RUN, events: [frame] },
    },
  }));
  const journal = createServerJournal({ runId: 'replay' });
  return replayEvents(rows as never, { preserveRunScope: true })
    .map((event) => journal.event(event))
    .reduce(applyFrame, emptyTranscript());
}

/** 渲染后点开处理记录（若有），只数结构。 */
function measure(transcript: Transcript, phase: 'running' | 'idle') {
  const view = render(
    <TranscriptPane
      transcript={transcript}
      session={{ sessionId: 's1', workspaceId: 'w1', phase, pendingRequests: [] }}
    />,
  );
  const root = view.container;
  // 处理记录缺省展开到动作档（U02），不必点开。
  const summary = root.querySelector('[data-turn-process-summary]');
  const counted = {
    count: summary?.getAttribute('data-process-count') ?? null,
    processTools: root.querySelectorAll('[data-turn-process-content] [data-row="tool"]').length,
    processViews: root.querySelectorAll('[data-turn-process-content] [data-row="view"]').length,
    views: root.querySelectorAll('[data-row="view"]').length,
    tools: root.querySelectorAll('[data-row="tool"]').length,
  };
  view.unmount();
  return counted;
}

it('运行中各时点：工具已在处理记录导轨里，脚注只出现一次且在导轨之外', () => {
  const frames = realOrder();
  // 截到：脚注后、工具 1 开始后、工具 1 结束后、工具 2 结束后（正文定稿前）。
  const checkpoints = [
    { through: 2, tools: 0 },
    { through: 3, tools: 1 },
    { through: 4, tools: 1 },
    { through: 6, tools: 2 },
  ];
  for (const point of checkpoints) {
    const seen = measure(live(frames.slice(0, point.through)), 'running');
    // 运行中与完成后是同一条导轨（U02）：有工具就有处理记录，没有就不伪造。
    expect(seen.count).toBe(point.tools === 0 ? null : String(point.tools));
    expect(seen.processTools).toBe(point.tools);
    expect(seen.processViews).toBe(0);
    expect(seen.views).toBe(1);
    expect(seen.tools).toBe(point.tools);
  }
});

it('完成后：处理记录只计工具，脚注在处理记录之外且全页一次', () => {
  const seen = measure(live(realOrder()), 'idle');
  expect(seen).toMatchObject({ count: '2', processTools: 2, processViews: 0, views: 1 });
});

it('实时与历史回放对同一组帧给出相同的处理记录计数与脚注位置', () => {
  const fromLive = measure(live(realOrder()), 'idle');
  const fromReplay = measure(replayed(realOrder()), 'idle');
  expect(fromReplay.count).toBe('2');
  expect({
    count: fromReplay.count,
    processTools: fromReplay.processTools,
    processViews: fromReplay.processViews,
    views: fromReplay.views,
  }).toEqual({
    count: fromLive.count,
    processTools: fromLive.processTools,
    processViews: fromLive.processViews,
    views: fromLive.views,
  });
});

it('旧脚注带工具回放：同键纠正帧把它移出处理记录；无纠正时它被算进处理记录', () => {
  const legacy = realOrder(footer(true));
  const corrected = measure(replayed([...legacy, footer()]), 'idle');
  const uncorrected = measure(replayed(legacy), 'idle');
  expect(corrected).toMatchObject({ count: '2', processTools: 2, processViews: 0, views: 1 });
  // 对照组：没有纠正帧时正是缺陷形态，证明本用例能区分两者。
  expect(uncorrected).toMatchObject({ count: '3', processTools: 2, processViews: 1 });
});
