/**
 * **上下文快满了这件事，必须看得见。**
 *
 * `context.pressure` 是运行时在用量逼近上限时发的提前预警——它存在的全部意义就是让
 * 用户来得及收尾或另开一轮。而此前它到了界面就没了：`transcript-model.ts` 的
 * `knownType` 不认这个类型，于是那一行被判成 `unknown`；`noticeFields` 对它返回空对象，
 * 行没有正文，最后被 `rowHasSurface` 整个滤掉。
 *
 * 也就是说：**宿主侧一直在发，屏幕上一个字都没有**。这条链上没有任何一处会报错——
 * 用户填了上下文窗口、以为提醒开着，然后照旧撞上限。
 *
 * 断言落在**行存在且带得出数字**上，不断言文案：措辞会改，而「这一行在不在」不会。
 */
import { noticeFields } from '@/features/conversation/model/transcript/notice-fields.js';
import {
  applyFrame,
  emptyTranscript,
  visibleRows,
} from '@/features/conversation/model/transcript/transcript-model.js';

import { describe, expect, it } from 'vitest';

/** 造一帧宿主真会发的压力事件。字段名与 `protocol/events.ts` 的 `ContextPressureEvent` 一致。 */
function pressureFrame(estimatedTokens: number, limitTokens: number) {
  return {
    seq: 1,
    ts: 1_700_000_000_000,
    sessionId: 's1',
    runId: 'r1',
    event: {
      type: 'context.pressure',
      estimatedTokens,
      limitTokens,
      thresholdRatio: 0.8,
      thresholdTokens: Math.round(limitTokens * 0.8),
    },
  } as unknown as Parameters<typeof applyFrame>[1];
}

describe('上下文压力提醒', () => {
  it('这一行认得出来，不落进 unknown', () => {
    const state = applyFrame(emptyTranscript(), pressureFrame(84_000, 100_000));
    const row = state.rows.at(-1);

    expect(row?.kind).toBe('notice');
  });

  it('带得出用量与上限——只说「快满了」而不给数字，用户没法判断还剩多少', () => {
    const fields = noticeFields({
      type: 'context.pressure',
      estimatedTokens: 84_000,
      limitTokens: 100_000,
      thresholdRatio: 0.8,
      thresholdTokens: 80_000,
    });

    expect(fields.name).toBeDefined();
    expect(String(fields.preview ?? '')).toContain('84');
    expect(String(fields.preview ?? '')).toContain('100');
  });

  /**
   * 断言走 `visibleRows` 而不是那个内部判定：**它才是界面真正调用的出口**，
   * 而这条 bug 的形态恰恰是「行建出来了、却在最后一关被滤掉」。
   */
  it('它进得了可见行——这条 bug 的形态就是行建出来了却在最后一关被滤掉', () => {
    const state = applyFrame(emptyTranscript(), pressureFrame(84_000, 100_000));
    const visible = visibleRows(state.rows, 0, state.rows.length);

    expect(visible.length).toBe(1);
    expect(visible[0]?.kind).toBe('notice');
  });
});
