/**
 * **队列快照在界面这一侧落到哪儿。**
 *
 * ## 为什么不挂进 `UiSession`
 *
 * `hydrate` 会用 `asSessions` 的白名单**整条重建** `sessions` 数组（今天只有
 * `preview` 靠 `keepSessionTitles` 救回来）。而 `archiveSession` 那条路 hydrate
 * 之后**不 attach**，于是挂在会话上的队列会消失，且没有任何一条路补得回来——
 * 直到下一次队列真的变了。
 *
 * 所以它是 `LiveState` 上单独一张表，与那条会被整份替换的数组无关。
 *
 * ## 空表与缺席是两件事
 *
 * 宿主发空表的意思是「我确认这条会话一项都没排」，界面据此把本地那份清干净；
 * 缺席（老宿主根本不发这种信封）的意思是「说不出来」，界面维持原样。两者混同的
 * 形态是：队列已经空了，而屏幕上那根条还挂着上一次的内容。
 */
import { describe, expect, it } from 'vitest';

import { applyEnvelope, emptyLive, reduceLive } from '@/app/composition/live-state.js';
import { queuedItemsOf } from '@/features/conversation/model/queue/session-queue.js';
import { parseClientEnvelope } from '@/platform/host/contracts/client-envelope.js';

const item = (id: string, text: string, at = 1) => ({ id, text, at });

function withQueue(sessionId: string, items: readonly { id: string; text: string; at: number }[]) {
  return applyEnvelope(emptyLive(), { type: 'queue', sessionId, items });
}

describe('队列快照', () => {
  it('按会话归位，不串到别人头上', () => {
    const one = withQueue('s1', [item('a', '甲'), item('b', '乙')]);
    const two = applyEnvelope(one, { type: 'queue', sessionId: 's2', items: [item('c', '丙')] });

    expect(queuedItemsOf(two, 's1').map((one) => one.text)).toEqual(['甲', '乙']);
    expect(queuedItemsOf(two, 's2').map((one) => one.text)).toEqual(['丙']);
    // 没听说过的会话就是没有，不是 undefined 崩在调用点上。
    expect(queuedItemsOf(two, 's3')).toEqual([]);
  });

  it('空表把本地那份清干净——它是「确认一项都没有」，不是「说不出来」', () => {
    const filled = withQueue('s1', [item('a', '甲')]);
    const emptied = applyEnvelope(filled, { type: 'queue', sessionId: 's1', items: [] });

    expect(queuedItemsOf(emptied, 's1')).toEqual([]);
  });

  it('后一份快照整体替换前一份——它是全量，不是增量', () => {
    const filled = withQueue('s1', [item('a', '甲'), item('b', '乙')]);
    const next = applyEnvelope(filled, {
      type: 'queue',
      sessionId: 's1',
      items: [item('b', '乙')],
    });

    expect(queuedItemsOf(next, 's1').map((one) => one.id)).toEqual(['b']);
  });

  it('hydrate 不许把它抹掉——归档一条会话之后没有人会再 attach 一次', () => {
    const filled = withQueue('s1', [item('a', '甲')]);
    const after = reduceLive(filled, { type: 'hydrate', sessions: [] });

    expect(queuedItemsOf(after, 's1').map((one) => one.text)).toEqual(['甲']);
  });
});

describe('队列信封的白名单重建', () => {
  it('认得出形状对的那一份', () => {
    const parsed = parseClientEnvelope({
      type: 'queue',
      sessionId: 's1',
      items: [{ id: 'a', text: '甲', at: 3 }],
    });

    expect(parsed).toEqual({
      type: 'queue',
      sessionId: 's1',
      items: [{ id: 'a', text: '甲', at: 3 }],
    });
  });

  it('字段缺一笔就整条丢掉，不许半截落地', () => {
    // 少了 `at`：半截落地的形态是界面画出一个没有时刻的幽灵项。
    expect(
      parseClientEnvelope({ type: 'queue', sessionId: 's1', items: [{ id: 'a', text: '甲' }] }),
    ).toBeUndefined();
    // `items` 根本不是数组。
    expect(parseClientEnvelope({ type: 'queue', sessionId: 's1', items: '甲' })).toBeUndefined();
    // 没有 `sessionId`：不知道该归给谁。
    expect(parseClientEnvelope({ type: 'queue', items: [] })).toBeUndefined();
  });
});
