/**
 * **一段思考的增量在帧流里不是连着的。**
 *
 * 协议对文本段的约定写在 `protocol/events.ts` 的 `MessageEndEvent` 上，只有一句：
 * 「同一通道在任一时刻至多有一个未结束的文本段」——它约束的是**通道**，
 * 从来没说过"同一段的增量之间不会插进别的帧"。
 *
 * 这条用例把那个差别摆到帧上。消费者若把"这一段的落点"理解成"转录里的最后一行"，
 * 下面任何一种交错都会把一段思考切成一堆各自独立的碎块（用户实测：一屏「思考 /
 * 需要」「思考 / 用」「思考 / 扩展能力」，每块一两个字）。判据因此落在**帧序列**上，
 * 不落在任何一端的呈现上：
 *
 *  1. 同一次模型请求里，思考增量之间夹着 `tool.pending`——模型一边想一边开工具调用
 *     （`model/stream.ts` 收到 `tool_call_start` 就报一次），这是推理模型的常态；
 *  2. 思考增量与正文增量逐条交替——端点在同一条 SSE delta 里同时给 `content` 与
 *     `reasoning_content` 时，`model/openai/chunks.ts` 的 `textDeltasOf` 就会
 *     按 content → reasoning 的顺序各发一条，于是两个通道在帧流上逐条穿插。
 *
 * 同时钉住**重组这段话所需的东西协议已经给了**：同一段的每条增量与收尾的
 * `message.end` 共享同一个 `messageId`，且通道字段永远在。少了这一条，
 * 「按段归组」在客户端就无从谈起，而不是"客户端偷懒"。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

interface SeenFrame {
  readonly seq: number;
  readonly type: string;
  readonly channel?: string | undefined;
  readonly messageId?: string | undefined;
}

/**
 * 跑一次真运行，收下这个会话的全部事件帧。
 *
 * 等的是**跑起来之后**的那个 `idle`：`attach` 自己会先发一条当前相位，
 * 拿它当收尾会在 run 还没开始时就结束等待（与 `run-failure.test.ts` 同一条）。
 */
async function framesOf(transport: ModelTransport): Promise<readonly SeenFrame[]> {
  return withHost(
    async (host) => {
      await openWorkspace(host);
      await provisionModel(host);
      await host.createSession('seg', 'w1');

      const frames: SeenFrame[] = [];
      let started = false;
      let done = (): void => undefined;
      const settled = new Promise<void>((resolve) => {
        done = resolve;
      });
      const listener = (envelope: unknown): void => {
        const body = envelope as {
          type?: string;
          phase?: string;
          frame?: {
            seq: number;
            kind: string;
            event?: { type: string; channel?: string; messageId?: string };
          };
        };
        const frame = body.frame;
        if (body.type === 'frame' && frame !== undefined) {
          frames.push({
            seq: frame.seq,
            type: frame.event?.type ?? frame.kind,
            channel: frame.event?.channel,
            messageId: frame.event?.messageId,
          });
        }
        if (body.type !== 'status') {
          return;
        }
        if (body.phase === 'running') {
          started = true;
        } else if (body.phase === 'idle' && started) {
          done();
        }
      };
      host.onEnvelope(listener);
      host.attach(listener, 'seg', 0);
      await host.submit('seg', '干点活', 'workspace-write');
      await settled;
      return frames;
    },
    { transport },
  );
}

/** 这些帧里，思考增量的下标。 */
function reasoningAt(frames: readonly SeenFrame[]): readonly number[] {
  return frames
    .map((frame, index) => ({ frame, index }))
    .filter((one) => one.frame.type === 'message.delta' && one.frame.channel === 'reasoning')
    .map((one) => one.index);
}

/** 一边想一边开工具调用：`tool_call_start` 会当场报一次 `tool.pending`。 */
function thinkingWithToolsTransport(): ModelTransport {
  let step = 0;
  return {
    id: 'thinking-with-tools',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      step += 1;
      yield { type: 'message_start', messageId: `m${String(step)}` };
      if (step > 1) {
        yield { type: 'text_delta', text: '完事' };
        yield { type: 'stop', reason: 'end_turn' };
        yield { type: 'usage', usage: USAGE };
        return;
      }
      yield { type: 'reasoning_delta', text: '需要' };
      yield { type: 'tool_call_start', callId: 'c1', name: 'Glob' };
      yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{"pattern":"*"}' };
      yield { type: 'tool_call_end', callId: 'c1' };
      yield { type: 'reasoning_delta', text: '用' };
      yield { type: 'tool_call_start', callId: 'c2', name: 'Glob' };
      yield { type: 'tool_call_input_delta', callId: 'c2', partialJson: '{"pattern":"**"}' };
      yield { type: 'tool_call_end', callId: 'c2' };
      yield { type: 'reasoning_delta', text: '扩展能力' };
      yield { type: 'stop', reason: 'tool_use' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * 端点在同一条 delta 里同时给正文与推理：`textDeltasOf` 逐条各发一份，
 * 于是两个通道在帧流上**逐条**穿插。
 */
function interleavedChannelsTransport(): ModelTransport {
  return {
    id: 'interleaved-channels',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm1' };
      for (const [answer, reasoning] of [
        ['我', '需要'],
        ['来', '用'],
        ['做', '扩展能力'],
      ] as const) {
        yield { type: 'text_delta', text: answer };
        yield { type: 'reasoning_delta', text: reasoning };
      }
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

describe('一段文本的增量在帧流里的形态', () => {
  it('模型边想边开工具调用时，思考增量之间夹着 tool.pending', async () => {
    const frames = await framesOf(thinkingWithToolsTransport());
    const at = reasoningAt(frames);

    expect(at).toHaveLength(3);
    // 相邻两条思考增量之间**确实**隔着别的帧：这就是"最后一行"那个前提的反例。
    const between = frames.slice((at[0] ?? 0) + 1, at[1]).map((frame) => frame.type);
    expect(between).toContain('tool.pending');
    expect(at[1] ?? 0).toBeGreaterThan((at[0] ?? 0) + 1);
    expect(at[2] ?? 0).toBeGreaterThan((at[1] ?? 0) + 1);
  });

  it('端点同时给正文与推理时，两个通道的增量逐条交替', async () => {
    const frames = await framesOf(interleavedChannelsTransport());
    const channels = frames
      .filter((frame) => frame.type === 'message.delta')
      .map((frame) => frame.channel);

    // 六条增量属于两段，却一条都不挨着自己的同伴。
    expect(channels).toEqual(['answer', 'reasoning', 'answer', 'reasoning', 'answer', 'reasoning']);
  });

  it('同一段的每条增量与它的 message.end 共享同一个 messageId', async () => {
    const frames = await framesOf(interleavedChannelsTransport());
    const reasoning = frames.filter(
      (frame) =>
        (frame.type === 'message.delta' || frame.type === 'message.end') &&
        frame.channel === 'reasoning',
    );

    expect(reasoning.map((frame) => frame.type)).toEqual([
      'message.delta',
      'message.delta',
      'message.delta',
      'message.end',
    ]);
    // 少了这一条，客户端就真的只剩"猜最后一行"这一条路了。
    expect(new Set(reasoning.map((frame) => frame.messageId))).toEqual(new Set(['m1']));
  });
});
