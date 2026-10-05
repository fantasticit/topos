import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { replayEvents } from '@topos/core';
import { createServerJournal, type ServerFrame } from '@topos/core/protocol';

import { applyEnvelope, emptyLive } from '@/app/composition/live-state.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { ProcessCard } from '@/features/conversation/ui/transcript/ProcessCard.js';

const SESSION_ID = 'workflow-tools';
const RUN_ID = 'workflow-tools-run';
const WORKFLOW_TOOLS = ['workflow_list', 'workflow_load', 'workflow_start'] as const;

afterEach(cleanup);

function frame(seq: number, event: Record<string, unknown>): ServerFrame {
  return { v: 1, runId: RUN_ID, seq, ts: seq, kind: 'event', event } as unknown as ServerFrame;
}

function toolFrames(): readonly ServerFrame[] {
  return WORKFLOW_TOOLS.flatMap((name, index) => {
    const callId = `call-${String(index)}`;
    const input = name === 'workflow_list' ? {} : { name: '发布流程' };
    const seq = index * 2 + 1;
    return [
      frame(seq, { type: 'tool.started', callId, kind: 'other', name, input }),
      frame(seq + 1, { type: 'tool.finished', callId, kind: 'other', name, status: 'ok' }),
    ];
  });
}

describe('Workflow 工具进入 App 转录的真实帧链', () => {
  it('实时成功调用始终是已定稿的工具行，保留入参摘要且不伪造状态', () => {
    const state = applyEnvelope(emptyLive(), {
      type: 'frames',
      sessionId: SESSION_ID,
      frames: toolFrames(),
    });
    const rows = state.transcripts[SESSION_ID]?.rows ?? [];

    expect(rows.map((row) => row.kind)).toEqual(['tool', 'tool', 'tool']);
    expect(rows.map((row) => row.name)).toEqual(WORKFLOW_TOOLS);
    expect(rows.map((row) => row.summary)).toEqual([undefined, '发布流程', '发布流程']);
    expect(rows.every((row) => row.frozen)).toBe(true);
    expect(rows.every((row) => row.status === undefined)).toBe(true);
  });

  it('历史 workflow_start 经回放、日志本、转录投影后仍渲染为成功工具行', () => {
    const records = [
      {
        seq: 1,
        value: {
          type: 'assistant.message',
          toolCalls: [
            { callId: 'call-start', name: 'workflow_start', input: { name: '发布流程' } },
          ],
        },
      },
      {
        seq: 2,
        value: {
          type: 'tool.result',
          callId: 'call-start',
          name: 'workflow_start',
          output: 'ok',
          isError: false,
        },
      },
    ] as never;
    const journal = createServerJournal({ runId: `replay-${SESSION_ID}` });
    let transcript = emptyTranscript();
    for (const event of replayEvents(records)) {
      transcript = applyFrame(transcript, journal.event(event) as never);
    }
    const row = transcript.rows.find((item) => item.callId === 'call-start');

    expect(row?.kind).toBe('tool');
    expect(row?.frozen).toBe(true);
    expect(row?.status).toBeUndefined();
    expect(row?.summary).toBe('发布流程');
    if (row === undefined) {
      throw new Error('历史 workflow_start 未生成转录行');
    }

    const { container } = render(<ProcessCard row={row} />);
    expect(container.querySelector('[data-row="tool"][data-call-id="call-start"]')).not.toBeNull();
  });
});
