import type { QueuedItem } from '@/platform/host/contracts/queued-item.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

/**
 * **用户最近一次把话交出去**这件事的标识。两个来源拼在一起，任一变化都算一次。
 *
 * ## 为什么必须带上队列
 *
 * 本轮还在跑时发送**不产生任何转录行**——那句话进的是队列（`topos-session-queue` D5），
 * 画在输入框那一条，转录一动不动。而"翻着看历史时补一句"这件事**本来就多半发生在
 * 模型正在跑的时候**：只认转录行的话，这个功能恰好在它的主场里不生效。
 *
 * ## 认领那一刻会再跳一次，这是有意的
 *
 * 队列项被泵认领、变成转录里那一行时，前一半（队列尾）与后一半（最后一条用户行）
 * 先后各变一次，于是跳两回。第二回发生在用户没有动作的时刻——但那一刻正是**他排的
 * 那句话开始执行**，把他带到能看见进展的地方，与"模型源源不断长内容时别抢滚动条"
 * 不是一回事：后者是持续的，这一下是一次离散的、他自己引起的状态变化。
 *
 * ## 为什么不是"发送了几次"
 *
 * 发送那一下到那句话有可见落点之间隔着一次往返。按次数滚会滚到一个还没有那句话的
 * 底部，紧接着它落进来又把内容顶高一截——用户看到的是"跳了一下，然后那句话在屏幕外"。
 */
export function lastUserSignal(
  rows: readonly GuiRow[],
  queued: readonly QueuedItem[] = [],
): string | undefined {
  const row = lastUserRowId(rows);
  const latest = latestQueued(queued)?.id;
  if (row === undefined && latest === undefined) {
    return undefined;
  }
  // 两个键空间各自加前缀：队列项与转录行的标识撞上同一个串时，跳转会被静默吞掉。
  return `r:${row ?? ''}|q:${latest ?? ''}`;
}

/**
 * 队列里**最近交出去**的那一项——按提交时刻取，不是取数组的最后一个。
 *
 * 队列的顺序是**执行顺序**，用户改得动它：拖拽改序、「立即执行」把某项提到队首、
 * 「撤下此项」删掉一条，三样都会换掉数组末位，而它们恰恰是**与"交出一句话"相反**
 * 的动作——按数组尾取，用户拖到一半屏幕就被拽到底部。
 *
 * `at` 是宿主给的提交时刻，改序与插队都不改写它，因此它才是"最近说了什么"的那把尺。
 *
 * **仍有一处会误跳**：删掉的正好是最新那一项时，这一位跟着变，视图会回一次底部。
 * 记在 change 的已知口子里——要治得让队列信封带上"这次变化是谁引起的"，那是另一件事。
 */
function latestQueued(queued: readonly QueuedItem[]): QueuedItem | undefined {
  return queued.reduce<QueuedItem | undefined>(
    (best, one) => (best === undefined || one.at > best.at ? one : best),
    undefined,
  );
}

/** 转录里最后一条用户消息的标识。助手那一侧的行不算。 */
export function lastUserRowId(rows: readonly GuiRow[]): string | undefined {
  for (let at = rows.length - 1; at >= 0; at -= 1) {
    const row = rows[at];
    if (row?.role === 'user') {
      return row.id;
    }
  }
  return undefined;
}
