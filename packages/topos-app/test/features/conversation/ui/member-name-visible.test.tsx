/**
 * **团队成员的名字得在屏幕上。**
 *
 *  1. **只收到状态帧时整行不许消失**。协议里成员帧都带定位信息，正是因为**断线续传后才接上来的
 *     消费者可能从未见过开始帧**；投影兜底若按"有没有正文"过滤，那一行连同它的转圈一起从屏幕上
 *     消失——用户看到的是"没有人在跑"。
 *  2. **看板名册对空名字要有兜底**，不画一张只有图标的空卡。
 *
 * 判据落在**行为**上：名字（或退路）真的上了屏，且**不透明标识一个字符都不上屏**。
 */
import { memberWire } from '../../../fixtures/member-wire.js';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import {
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

afterEach(() => {
  cleanup();
});

/** 帧的形状由协议定；这里只关心投影看见了什么。 */
function frame(seq: number, event: Record<string, unknown>): never {
  return { kind: 'event', v: 2, ts: seq, runId: 'r1', seq, event: memberWire(event) } as never;
}

function feed(...events: readonly Record<string, unknown>[]): TranscriptState {
  return events.reduce(
    (state, event, at) => applyFrame(state, frame(at + 1, event)),
    emptyTranscript(),
  );
}

function paint(state: TranscriptState): string {
  render(<TranscriptPane transcript={state} session={undefined} />);
  return document.querySelector('[data-view="transcript"]')?.textContent ?? '';
}

describe('续传：没见过开始帧，那一行仍然在屏幕上', () => {
  it('只收到 member.status，成员那一行照样画得出来', () => {
    const state = feed({
      type: 'member.status',
      member: '阿岚',
      workItemId: 'wi-77ab04',
      status: 'running',
    });
    const screen = paint(state);

    // 成员归黑板卡的名册（`TeamBoard.tsx`）——续传时只收到状态帧的那一位也得在册。
    expect(document.querySelectorAll('[data-member-roster] [data-member-name]')).toHaveLength(1);
    expect(screen.includes('wi-77ab04')).toBe(false);
    expect(screen.includes('阿岚')).toBe(true);
  });
});

describe('名字空掉时那张卡不是空的', () => {
  const NAMELESS: readonly GuiRow[] = [
    {
      id: 'member::::wi-77ab04',
      kind: 'member',
      seq: 1,
      frozen: false,
      expert: 'researcher',
      status: 'running',
    },
  ];

  it('黑板名册说得出一个可读的称呼，且不摆不透明标识', () => {
    paint({ ...emptyTranscript(), rows: [...NAMELESS], lastSeq: 1 });
    // 名字那一格单独取：整张卡的 textContent 还带着「运行中」，空名字也照样非空。
    const member = document.querySelector('[data-member-roster] [data-roster-name]');

    expect((member?.textContent ?? '').trim()).not.toBe('');
    expect((document.body.textContent ?? '').includes('wi-77ab04')).toBe(false);
  });
});
