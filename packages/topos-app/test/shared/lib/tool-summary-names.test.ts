/**
 * 工具行的摘要必须**接到转录上**，否则名字查了等于没查。
 *
 * 实测原话：「界面渲染的是 id，不是名称，进度也没有翻译成对应的语言」。名字两样都在
 * 这份转录里——工作项带标题、子代理带专家名——只是 `upsertTool` 从来没去查。
 * 单测只能证明「给了查询函数它会用」，接没接上要在这一层验。
 */
import { describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { expertIdentityOf } from '@/shared/lib/agent-identity.js';
import type { ServerFrame } from '@topos/core/protocol';
import { unknownAgentEvent } from '@topos/core/protocol';
import { WORK_DELTA_EVENT } from '@topos/plugin-work/wire';

function frame(seq: number, event: object): ServerFrame {
  return { v: 2, runId: 'r', seq, ts: seq, kind: 'event', event } as unknown as ServerFrame;
}

function summaryOf(state: TranscriptState, callId: string): string | undefined {
  return state.rows.find((row) => row.kind === 'tool' && row.callId === callId)?.summary;
}

describe('工具行摘要接到转录', () => {
  it('推进任务的摘要是标题与中文状态，不是模型起的标识', () => {
    let state = applyFrame(
      emptyTranscript(),
      frame(
        1,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          added: [
            {
              id: 'cmsk-research',
              title: '招商蛇口深度调研',
              status: 'pending',
              scope: 'session',
              assignee: 'self',
            },
          ],
        }),
      ),
    );
    state = applyFrame(
      state,
      frame(2, {
        type: 'tool.started',
        callId: 'c1',
        kind: 'work',
        name: 'work_update',
        input: { id: 'cmsk-research', status: 'in_progress' },
      }),
    );

    expect(summaryOf(state, 'c1')).toBe('招商蛇口深度调研 → 运行中');
  });

  /*
   * 原先断言到 `researcher` 就收手了，而那**仍然是标识**：同一屏上子代理那张卡显示
   * 「调研员」，这张工具卡显示 `researcher`。回查之后还要再翻成给人看的称呼。
   */
  it('等待专家的摘要是专家的称呼，既不是 uuid 也不是标识', () => {
    let state = applyFrame(
      emptyTranscript(),
      frame(1, {
        type: 'subagent.started',
        id: '1391874d-6d2c-492a-b09e-f47ecf18f77a',
        expert: 'researcher',
        task: '查一遍财务表现',
      }),
    );
    state = applyFrame(
      state,
      frame(2, {
        type: 'tool.started',
        callId: 'c2',
        kind: 'subagent',
        name: 'subagent_wait',
        input: { id: '1391874d-6d2c-492a-b09e-f47ecf18f77a' },
      }),
    );

    expect(expertIdentityOf('researcher').label).not.toBe('researcher');
    expect(summaryOf(state, 'c2')).toBe(expertIdentityOf('researcher').label);
  });

  it('那一行还没到就退回标识，不空着也不硬造', () => {
    const state = applyFrame(
      emptyTranscript(),
      frame(1, {
        type: 'tool.started',
        callId: 'c3',
        kind: 'work',
        name: 'work_update',
        input: { id: '还没建出来', status: 'done' },
      }),
    );

    expect(summaryOf(state, 'c3')).toBe('还没建出来 → 已完成');
  });
});
