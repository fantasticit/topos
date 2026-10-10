/**
 * **一帧的线上形状**：逃生舱那层壳在出网之前脱掉，其余原样。
 *
 * ## 为什么它值一份自己的用例
 *
 * 这段逻辑原本只长在 `encodeFrame` 里（那时它叫 `toWireFrame`、是私有的），于是
 * 唯一测得到它的路径是"编码一遍再解码一遍"——最顺的那一条。转出成
 * {@link wireFrameOf} 之后它接到了**桌面宿主每一条信封的出口**上
 * （`topos-host` 的 `deliverEnvelope`），而转出时新增的那条宽容（收 `unknown`）
 * 恰恰只有直接调用才试得出来：载荷缺失、载荷是原始值、双重包裹、非帧输入。
 *
 * 这些不是假想的边界。桌面那条缺陷（插件事件带着 `type: '$unknown'` 上线，对端
 * 再包一层）产生的正是**双重包裹**那个形状。
 */
import { describe, expect, it } from 'vitest';

import {
  parseServerFrame,
  PROTOCOL_MAJOR_VERSION,
  wireFrameOf,
  UNKNOWN_EVENT_TYPE,
} from '@/protocol/index.js';

const HEAD = { v: PROTOCOL_MAJOR_VERSION, runId: 'r1', seq: 1, ts: 1 } as const;

function eventFrame(event: unknown): Record<string, unknown> {
  return { ...HEAD, kind: 'event', event };
}

describe('一帧的线上形状', () => {
  it('逃生舱事件换回它自己的载荷', () => {
    const wire = wireFrameOf(
      eventFrame({
        type: UNKNOWN_EVENT_TYPE,
        unknownType: 'topos.notes.list',
        payload: { type: 'topos.notes.list', message: '三项' },
      }),
    ) as { event: Record<string, unknown> };

    expect(wire.event).toEqual({ type: 'topos.notes.list', message: '三项' });
  });

  /**
   * **不是逃生舱就连引用都不动。** 它接在每条信封的出口上，而那是热路径；
   * 顺手浅拷一份既白烧内存，也会让"这一帧有没有被改过"变得说不清。
   */
  it('普通帧原样返回同一个对象', () => {
    const frame = eventFrame({ type: 'message.delta', channel: 'answer', text: '在' });

    expect(wireFrameOf(frame)).toBe(frame);
  });

  it('不是帧的东西原样返回', () => {
    expect([wireFrameOf(undefined), wireFrameOf('一行字'), wireFrameOf(7)]).toEqual([
      undefined,
      '一行字',
      7,
    ]);
  });

  /**
   * **载荷不是对象时一层都不剥，而且剥不得。**
   *
   * 剥出去的东西会成为帧的 `event`。剥一个 `undefined` 出去，对端解码判
   * `missing-field` 把**整帧**丢掉，而两端都不报一个字——`presentation.ts` 的文件头
   * 亲口描述过这种失败。判据因此落在"对端还认不认得这一帧"上，不是落在字段形状上。
   */
  it.each([
    ['载荷缺席', undefined],
    ['载荷是一句话', '不是对象'],
    ['载荷是 null', null],
    ['载荷是数组', [1, 2]],
  ])('%s 时原样放行，对端仍解得开这一帧', (_name, payload) => {
    const frame = eventFrame({ type: UNKNOWN_EVENT_TYPE, unknownType: 'topos.x.y', payload });

    const decoded = parseServerFrame(JSON.parse(JSON.stringify(wireFrameOf(frame))));

    expect(decoded.ok).toBe(true);
  });

  /**
   * **双重包裹一层都不剥。**
   *
   * 这个形状说明上游把一个已经包过的事件又包了一次（桌面那条缺陷线上就是它）。
   * 剥掉一层只会把证据抹平、让人以为一切正常；留着它，界面那行本体会把两层壳都
   * 摆出来，而那是查这类问题唯一的线索。
   */
  it('双重包裹的原样留着，不替上游遮丑', () => {
    const doubled = eventFrame({
      type: UNKNOWN_EVENT_TYPE,
      unknownType: UNKNOWN_EVENT_TYPE,
      payload: {
        type: UNKNOWN_EVENT_TYPE,
        unknownType: 'topos.notes.list',
        payload: { type: 'topos.notes.list' },
      },
    });

    expect(wireFrameOf(doubled)).toBe(doubled);
  });

  /**
   * **幂等**。这一条是"在出口处统一过一遍"这个做法的全部依据：某条路上帧可能已经
   * 被编码过了，再过一次不许再剥一层。
   */
  it('过两次和过一次一样', () => {
    const frame = eventFrame({
      type: UNKNOWN_EVENT_TYPE,
      unknownType: 'topos.notes.list',
      payload: { type: 'topos.notes.list', message: '三项' },
    });
    const once = wireFrameOf(frame);

    expect(wireFrameOf(once)).toEqual(once);
  });
});
