/**
 * **「接收入参 N B」是一行状态，不是正文。**
 *
 * `tool.pending` 说的是"模型正在生成这次调用的入参"。此前它被写进 `preview`——
 * 而 `preview` 同时是**后续真实输出的累加器**。两个后果，用户都看见了：
 *
 *  1. **占位赖着不走。** `tasklist_update` / 派发类这些没有输出的工具，
 *     从头到尾就显示「接收入参 0 B」，一整屏都是它；
 *  2. **真输出被粘在占位后面。** 实测截图里是
 *     `接收入参 0 B/Users/zhaoxu/.bashrc: line 8: ...`——两段毫不相干的文字连在一起。
 *
 * 而且实测（`topos-host` 的帧埋点）表明：入参一次给全的工具，`tool.pending` 的
 * `bytes` **恒为 0**。也就是说这行字在绝大多数调用上连信息量都没有。
 *
 * 所以：字节数进它自己的字段，只在**真的有字节、且还没有正文**时才露面。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ProcessCard } from '@/features/conversation/ui/transcript/ProcessCard.js';

import {
  applyFrame,
  emptyTranscript,
  surfaceRows,
} from '@/features/conversation/model/transcript/transcript-model.js';
import {
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import type { ServerFrame } from '@topos/core/protocol';

function event(seq: number, body: Record<string, unknown>): ServerFrame {
  return { v: 2, runId: 'r1', seq, ts: seq, kind: 'event', event: body } as never;
}

function feed(frames: readonly ServerFrame[]): TranscriptState {
  return frames.reduce(applyFrame, emptyTranscript());
}

function toolRow(state: TranscriptState, callId: string) {
  return state.rows.find((row) => row.callId === callId);
}

describe('入参那一行不混进正文', () => {
  it('没有输出的工具，正文是空的——不是一行「接收入参 0 B」', () => {
    const state = feed([
      event(1, { type: 'tool.pending', callId: 'c1', name: 'tasklist_update', bytes: 0 }),
      event(2, { type: 'tool.started', callId: 'c1', name: 'tasklist_update' }),
      event(3, { type: 'tool.finished', callId: 'c1', name: 'tasklist_update' }),
    ]);

    expect(toolRow(state, 'c1')?.preview ?? '').toBe('');
  });

  it('真输出不许被粘在占位后面', () => {
    const state = feed([
      event(1, { type: 'tool.pending', callId: 'c1', name: 'Bash', bytes: 0 }),
      event(2, { type: 'tool.started', callId: 'c1', name: 'Bash' }),
      event(3, { type: 'tool.progress', callId: 'c1', name: 'Bash', text: 'line 8: 找不到' }),
    ]);

    // 实测截图里是「接收入参 0 B/Users/zhaoxu/.bashrc: line 8: ...」。
    expect(toolRow(state, 'c1')?.preview).toBe('line 8: 找不到');
  });

  it('入参真的在流式传输时，字节数仍然报得出来——只是不占正文', () => {
    const state = feed([
      event(1, { type: 'tool.pending', callId: 'c1', name: 'Write', bytes: 4096 }),
    ]);

    const row = toolRow(state, 'c1');
    expect(row?.argBytes).toBe(4096);
    expect(row?.preview ?? '').toBe('');
  });

  it('字节数是 0 就当没有——那一行连信息量都没有', () => {
    const state = feed([event(1, { type: 'tool.pending', callId: 'c1', name: 'Write', bytes: 0 })]);

    expect(toolRow(state, 'c1')?.argBytes).toBeUndefined();
  });

  /**
   * 工具行**只要存在就该看得见**，哪怕它一个字节的输出都没有。
   *
   * 此前靠那行占位撑着：`rowHasSurface` 要求正文非空，占位一去掉，
   * `tasklist_update` 这类调用就会整行消失——用户连"它调了什么"都看不到了。
   * 标题本身就是内容（「任务列表」「派出专家」），不需要正文来证明自己存在。
   */
  it('没有输出的工具行照样出现在转录里', () => {
    const state = feed([
      event(1, { type: 'tool.started', callId: 'c1', name: 'tasklist_update' }),
      event(2, { type: 'tool.finished', callId: 'c1', name: 'tasklist_update' }),
    ]);

    expect(surfaceRows(state.rows).map((row) => row.callId)).toEqual(['c1']);
  });
});

/**
 * 判据搬到**渲染层**，因为它现在在那里才成立：字节数不再是行上的一个
 * `detailKind`，而是 `ProcessCard` 在"正文还空着"这一刻自己拼的一行。
 *
 * 意图一个字没变——那行字**不进 markdown 渲染器**（它不是模型写的正文，
 * 进去只白花一次解析），而真正的工具输出照旧走渲染器。
 */
describe('入参那一行怎么画', () => {
  afterEach(cleanup);

  it('正文还空着时报字节数，且不进渲染器', () => {
    const state = feed([
      event(1, { type: 'tool.pending', callId: 'c1', name: 'Write', bytes: 8_192 }),
    ]);

    render(<ProcessCard row={state.rows[0] as GuiRow} />);

    expect(
      document.querySelector('[data-process-detail]')?.getAttribute('data-process-detail'),
    ).toBe('plain');
  });

  it('正文一到就换成正文，且走 markdown', () => {
    const state = feed([
      event(1, { type: 'tool.pending', callId: 'c1', name: 'Write', bytes: 8_192 }),
      event(2, { type: 'tool.progress', callId: 'c1', name: 'Write', text: '# 标题' }),
    ]);

    render(<ProcessCard row={state.rows[0] as GuiRow} />);

    expect(
      document.querySelector('[data-process-detail]')?.getAttribute('data-process-detail'),
    ).toBe('markdown');
    // 字节数让位给正文：两者不并存，否则又是一行噪音。
    expect(document.body.textContent).not.toContain('接收入参');
  });
});
