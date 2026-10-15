/**
 * 扩展事件的**呈现描述**（`topos-plugin-surface` D1 的生产端）。
 *
 * 界面那一层（`topos-app` 的 `presentation.ts` + `PresentationCard.tsx`）建好之后
 * **零生产者**：`grep 'display'` 在 core 与所有插件包里一个都不命中。本文件守的是
 * 补上的那一半——插件怎么把一份呈现描述发到线上，以及它发出去的东西**真的过得了
 * 解码器那一关**。
 *
 * 关键的一条不是"字段拼对了"，是**载荷里必须自带 `type`**：`toWireFrame` 把逃生舱
 * 分支的 `payload` 整个当成线上的 `event` 写回去，而解码器要求 `event.type` 是非空
 * 字符串。漏了它，插件发出的每一帧都会被对端整帧丢掉，且本端一个字都不报。
 */
import { describe, expect, it } from 'vitest';

import { decodeFrame, encodeFrame } from '@/protocol/codec';
import { isUnknownAgentEvent } from '@/protocol/events';
import { PRESENTATION_FIELD, extensionDisplayEvent } from '@/protocol/presentation';
import { PROTOCOL_MINOR_VERSION, PROTOCOL_VERSION } from '@/protocol/version';
import type { EventFrame } from '@/protocol/frames';

const DISPLAY = {
  title: 'Synthetic title',
  icon: 'fixture',
  tone: 'neutral',
  initiallyExpanded: false,
  tag: 'Fixture',
  summary: 'Synthetic summary',
  state: 'ready',
  blocks: [
    {
      kind: 'fields' as const,
      fields: [{ key: 'field-a', value: 'value-a' }],
    },
    { kind: 'text' as const, text: '面向用户的普通正文', format: 'prose' as const },
  ],
};

function frameOf(event: EventFrame['event']): EventFrame {
  return {
    v: PROTOCOL_VERSION,
    vMinor: PROTOCOL_MINOR_VERSION,
    runId: 'r1',
    seq: 3,
    ts: 1_700_000_000_000,
    kind: 'event',
    event,
  };
}

/** 走真编解码器兜一圈，拿回对端看到的那个事件。 */
function roundTrip(event: EventFrame['event']): Record<string, unknown> {
  const decoded = decodeFrame(encodeFrame(frameOf(event)));
  if (!decoded.ok || decoded.frame.kind !== 'event') {
    throw new Error(`这一帧应当解得出来：${decoded.ok ? '不是事件帧' : decoded.error.message}`);
  }
  const back = decoded.frame.event;
  if (!isUnknownAgentEvent(back)) {
    throw new Error('扩展事件在对端应当落进 `$unknown` 逃生舱');
  }
  return back.payload as Record<string, unknown>;
}

describe('插件发一份呈现描述', () => {
  it('对端从逃生舱里拿回的载荷带着插件自己的线上类型与原样的 display', () => {
    const event = extensionDisplayEvent({
      pluginId: 'fixture.synthetic',
      name: 'presented',
      display: DISPLAY,
    });
    const payload = roundTrip(event);

    expect(event.unknownType).toBe('fixture.synthetic.presented');
    // 载荷自带 `type`：解码器按 `event.type` 判帧，缺了它整帧作废且本端不报错。
    expect(payload.type).toBe('fixture.synthetic.presented');
    expect(payload[PRESENTATION_FIELD]).toEqual(DISPLAY);
  });

  it('降级正文给了才写进载荷，没给就没有这个键', () => {
    const withMessage = extensionDisplayEvent({
      pluginId: 'fixture.synthetic',
      name: 'presented',
      display: DISPLAY,
      message: 'Synthetic fallback',
    });
    const without = extensionDisplayEvent({
      pluginId: 'fixture.synthetic',
      name: 'presented',
      display: DISPLAY,
    });

    // 读不出 display 的对端退回一行正文（`transcript-foreign.ts` 取的就是 `message`）。
    expect(roundTrip(withMessage).message).toBe('Synthetic fallback');
    expect(Object.hasOwn(roundTrip(without), 'message')).toBe(false);
  });

  it('线上类型撞上核心事件类型时当场拒绝，而不是发一条会被 core 解释掉的帧', () => {
    expect(() =>
      extensionDisplayEvent({ pluginId: 'run', name: 'started', display: DISPLAY }),
    ).toThrow(/run\.started/);
  });
});
