/**
 * **一段思考被切成一堆一两个字的块。**
 *
 * 用户实测原话：「新的对话的消息渲染会乱，形如：思考/需要、思考/用、思考/扩展能力」。
 *
 * 根因（另一路 agent 在**帧流上**坐实过，不是推测）：`appendDelta` 把「这一段该落在哪」
 * 理解成「转录里的**最后一行**」。协议给的不变式不是这个——`protocol/events.ts` 明写
 * 「同一通道在任一时刻至多有一个未结束的文本段」，约束的是**通道**，从没说过同一段的
 * 增量在帧流上是连着的。
 *
 * 真实帧流里两种交错都会发生：
 *
 *  1. `tool.pending` 夹在思考增量之间——模型边想边开工具调用时**必然**发生；
 *  2. 思考与正文增量**逐条交替**——端点在同一条 SSE delta 里同时给 `content` 与
 *     `reasoning_content` 时，`model/openai/chunks.ts` 会按 content → reasoning 各发一条。
 *
 * 第 2 种就是用户看到的那个形态，逐字对得上。
 *
 * 自相矛盾在同一个文件里：`freezeText` 冻结的是该通道**所有**未定稿的行（按正确的
 * 不变式写），而 `appendDelta` 按一个更强的、错的假设写。
 */
import { describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import type { ServerFrame } from '@topos/core/protocol';

function frame(seq: number, event: Record<string, unknown>): ServerFrame {
  return { v: 2, runId: 'r', seq, ts: seq, kind: 'event', event } as unknown as ServerFrame;
}

function delta(seq: number, channel: 'reasoning' | 'answer', text: string): ServerFrame {
  return frame(seq, { type: 'message.delta', channel, text, messageId: 'm1' });
}

function textsOf(state: TranscriptState, kind: 'think' | 'text'): readonly string[] {
  return state.rows.filter((row) => row.kind === kind).map((row) => row.text ?? '');
}

function feed(frames: readonly ServerFrame[]): TranscriptState {
  return frames.reduce(applyFrame, emptyTranscript());
}

describe('增量的归组按通道，不按"最后一行"', () => {
  it('两个通道逐条交替时，各自仍然是一段', () => {
    const state = feed([
      delta(1, 'reasoning', '需要'),
      delta(2, 'answer', '我'),
      delta(3, 'reasoning', '用'),
      delta(4, 'answer', '来'),
      delta(5, 'reasoning', '扩展能力'),
      delta(6, 'answer', '做'),
    ]);

    // 用户看到的是「思考/需要、思考/用、思考/扩展能力」三块——那正是这一条要防的。
    expect(textsOf(state, 'think')).toEqual(['需要用扩展能力']);
    expect(textsOf(state, 'text')).toEqual(['我来做']);
  });

  it('工具调用夹在思考中间时不把它切开——模型边想边开工具是常态', () => {
    const state = feed([
      delta(1, 'reasoning', '先看看'),
      frame(2, { type: 'tool.pending', callId: 'c1', name: 'tasklist_create', bytes: 0 }),
      delta(3, 'reasoning', '这个文件'),
    ]);

    expect(textsOf(state, 'think')).toEqual(['先看看这个文件']);
  });

  /**
   * **投影不认识的事件更危险**：它们落进兜底分支、追加一行没有正文的行，随后被
   * `rowHasSurface` 滤掉——屏幕上看不见那个断点，但那一段确确实实被切开了。
   */
  it('投影不认识的事件夹在中间也不切——那种断点在屏幕上根本看不见', () => {
    const state = feed([
      delta(1, 'reasoning', '想一下'),
      frame(2, { type: '未来才有的事件', whatever: true }),
      delta(3, 'reasoning', '再动手'),
    ]);

    expect(textsOf(state, 'think')).toEqual(['想一下再动手']);
  });

  it('定稿之后再来的增量另起一段——那是真的第二段', () => {
    const state = feed([
      delta(1, 'reasoning', '第一段'),
      frame(2, { type: 'message.end', channel: 'reasoning', messageId: 'm1' }),
      delta(3, 'reasoning', '第二段'),
    ]);

    expect(textsOf(state, 'think')).toEqual(['第一段', '第二段']);
  });

  it('想与说不许并成一类——它们是两个通道', () => {
    const state = feed([delta(1, 'reasoning', '想'), delta(2, 'answer', '说')]);

    expect(textsOf(state, 'think')).toEqual(['想']);
    expect(textsOf(state, 'text')).toEqual(['说']);
  });
});
