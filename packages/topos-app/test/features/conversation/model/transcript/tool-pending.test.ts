/**
 * 「模型正在生成工具入参」也要画到桌面端（协议次版本 11 的 `tool.pending`）。
 *
 * 不接的后果与命令行那边一模一样：一次响应的绝大部分 token 可能全花在工具入参上
 * （实测是 9 分 55 秒生成一次 `Write` 的 `content`），而那段时间里没有 `message.delta`
 * （它不是在说话）、没有 `tool.started`（那要等整个响应流完）。屏幕上一片静默，
 * 「模型在写一个大文件」与「端点挂了」于是长得一模一样。
 *
 * 判据：
 *
 *  1. 它是**工具行**，不是掉进逃生舱的 unknown 行；
 *  2. 与后续的 `tool.started` / `tool.finished` **归到同一行**（按 callId），
 *     而不是先画一行"待定"再画一行"开始"；
 *  3. 报的是**已收到多少**，且这个数会变——一个不变的数字与静止无异。
 */
import { describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';

function frame(seq: number, event: Record<string, unknown>) {
  return { kind: 'event', seq, event } as never;
}

/** 按序喂帧。转录是**逐帧累积**的，一次喂一批才看得出归组对不对。 */
function applyFrames(state: TranscriptState, frames: readonly never[]): TranscriptState {
  return frames.reduce(applyFrame, state);
}

describe('入参生成中的信号进转录', () => {
  it('是工具行，不是掉进逃生舱的未知行', () => {
    const state = applyFrames(emptyTranscript(), [
      frame(1, { type: 'tool.pending', callId: 'c1', name: 'Write', bytes: 0 }),
    ]);

    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]?.kind).toBe('tool');
    expect(state.rows[0]?.callId).toBe('c1');
  });

  it('与后续的开始、结束归到同一行——不是先画一行"待定"再画一行"开始"', () => {
    const state = applyFrames(emptyTranscript(), [
      frame(1, { type: 'tool.pending', callId: 'c1', name: 'Write', bytes: 0 }),
      frame(2, { type: 'tool.pending', callId: 'c1', name: 'Write', bytes: 8_192 }),
      frame(3, { type: 'tool.started', callId: 'c1', name: 'Write', kind: 'write' }),
      frame(4, { type: 'tool.finished', callId: 'c1', name: 'Write', kind: 'write', status: 'ok' }),
    ]);

    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]?.frozen).toBe(true);
  });

  /**
   * 字节数**搬进了自己的字段**（`argBytes`），不再写进 `preview`。
   *
   * 意图没变，位置变了：`preview` 同时是后续真实输出的累加器，把一行状态写进去，
   * 没有输出的工具就永远显示「接收入参 0 B」，有输出的把真输出粘在占位后面
   * （详见 `tool-arg-noise.test.ts`）。
   */
  it('报的是已收到多少，且这个数**会变**', () => {
    const first = applyFrames(emptyTranscript(), [
      frame(1, { type: 'tool.pending', callId: 'c1', name: 'Write', bytes: 4_096 }),
    ]);
    const second = applyFrames(first, [
      frame(2, { type: 'tool.pending', callId: 'c1', name: 'Write', bytes: 65_536 }),
    ]);

    expect(first.rows[0]?.argBytes).toBe(4_096);
    // 累计字节是**替换**不是追加：它本来就是累计值，拼起来会变成一串越来越长的废话。
    expect(second.rows[0]?.argBytes).toBe(65_536);
    // 而正文自始至终没被它碰过。
    expect(second.rows[0]?.preview ?? '').toBe('');
  });

  it('两个调用各自成行，互不串台', () => {
    const state = applyFrames(emptyTranscript(), [
      frame(1, { type: 'tool.pending', callId: 'c1', name: 'Write', bytes: 4_096 }),
      frame(2, { type: 'tool.pending', callId: 'c2', name: 'Bash', bytes: 128 }),
    ]);

    expect(state.rows).toHaveLength(2);
    expect(state.rows.map((row) => row.callId)).toEqual(['c1', 'c2']);
  });
});
