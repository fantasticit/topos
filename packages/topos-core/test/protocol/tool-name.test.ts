/**
 * 增补四 · 工具结束事件自带足以呈现的标识（工具名）。
 *
 * 这一条的理由与该事件**重复携带工具类别**的理由一字不差：断线续传后接入的消费者
 * 可能从未见过对应的 `tool.started`。既然为此重复了 `kind`，就没有任何理由不重复 `name`——
 * 缺了它，续传后的界面只能显示一个无意义的调用标识（`call_00_NYrRfDCVk0no…`）。
 *
 * 因此本文件钉三件事：
 *  1. **只拿到结束事件**也能读出工具名，一次都不回溯此前的帧；
 *  2. 它与 `kind` 同处一条边界上——两者要么都自带，要么"续传后可呈现"这句话只成立一半；
 *  3. 降级方向安全：增补**没有**给解码器加新的必填校验，老端发来的、不含 `name` 的
 *     结束事件照常解码，且解码器**不擅自补字段**（否则"已知事件对象原样转发"当场破功）。
 */
import { describe, expect, it } from 'vitest';

import { decodeServerFrame, encodeFrame } from '@/protocol/codec';
import { isAgentEventType } from '@/protocol/events';
import type { ToolFinishedEvent } from '@/protocol/events';
import { PROTOCOL_MAJOR_VERSION } from '@/protocol/version';

const head = { v: PROTOCOL_MAJOR_VERSION, runId: 'run-1', seq: 1, ts: 1 } as const;

const line = (raw: Record<string, unknown>): string => JSON.stringify(raw);

/** 解出一个事件帧的事件；解码失败或不是事件帧时直接让用例红。 */
function eventOf(wire: string): unknown {
  const decoded = decodeServerFrame(wire);
  if (!decoded.ok) {
    throw new Error(`解码失败：${decoded.error.code}`);
  }
  if (decoded.frame.kind !== 'event') {
    throw new Error(`不是事件帧：${decoded.frame.kind}`);
  }
  return decoded.frame.event;
}

describe('增补四 · 续传后仍能显示工具名', () => {
  it('消费者只收到结束事件，也能直接读出工具名，无需回溯此前的帧', () => {
    // 刻意不构造这次调用的 tool.started：本用例模拟的正是"开始之后才接入"。
    const event = eventOf(
      line({
        ...head,
        kind: 'event',
        event: {
          type: 'tool.finished',
          callId: 'call_00_NYrRfDCVk0no',
          kind: 'exec',
          name: 'Bash',
          status: 'ok',
          durationMs: 12,
        },
      }),
    );

    expect(event).toEqual({
      type: 'tool.finished',
      callId: 'call_00_NYrRfDCVk0no',
      kind: 'exec',
      name: 'Bash',
      status: 'ok',
      durationMs: 12,
    });
    expect(isAgentEventType('tool.finished')).toBe(true);
  });

  it('名称与类别同处一条边界上：结束事件把两者一起自带，缺一条这句话就只成立一半', () => {
    const finished: ToolFinishedEvent = {
      type: 'tool.finished',
      callId: 'c-1',
      kind: 'search',
      name: 'Grep',
      status: 'error',
      error: { code: 'TOOL_FAILED', message: '无匹配' },
    };

    // 断言的是"这两个字段都在结束事件自己身上"，而不是它们的取值好不好看。
    expect([finished.kind, finished.name]).toEqual(['search', 'Grep']);
  });
});

describe('增补四的降级方向 · 次版本与旧端', () => {
  // 次版本号本身写死在 test/protocol/increments.test.ts 一处（那里说明了为什么只此一处）。

  it('增补没有给解码器加新的必填校验：不含 name 的结束事件照常收下', () => {
    const decoded = decodeServerFrame(
      line({
        ...head,
        kind: 'event',
        event: { type: 'tool.finished', callId: 'c-1', kind: 'exec', status: 'ok' },
      }),
    );

    expect(decoded.ok).toBe(true);
  });

  it('解码器不替老端补 name：已知事件对象原样转发，往返逐字节一致', () => {
    const wire = line({
      ...head,
      kind: 'event',
      event: { type: 'tool.finished', callId: 'c-1', kind: 'exec', status: 'ok' },
    });

    const event = eventOf(wire);

    // 若解码器"顺手"从别处补一个 name，这两条里必有一条红。
    expect(event).toEqual({ type: 'tool.finished', callId: 'c-1', kind: 'exec', status: 'ok' });
    expect(encodeFrame({ ...head, kind: 'event', event: event as ToolFinishedEvent })).toBe(wire);
  });

  it('新端多发的 name 对旧端只是一个未知字段：连同它一起原样中转，不被磨掉', () => {
    const raw = {
      ...head,
      kind: 'event',
      event: { type: 'tool.finished', callId: 'c-1', kind: 'exec', name: 'Bash', status: 'ok' },
    };

    const decoded = decodeServerFrame(line(raw));
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }

    expect(JSON.parse(encodeFrame(decoded.frame))).toEqual(raw);
  });
});
