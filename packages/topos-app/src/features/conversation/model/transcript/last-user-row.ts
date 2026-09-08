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
 * 队列项被泵认领、变成转录里那一行时，**转录那一半必变**，于是回一次底部。第二回发生
 * 在用户没有动作的时刻——但那一刻正是**他排的那句话开始执行**，把他带到能看见进展的
 * 地方，与"模型源源不断长内容时别抢滚动条"不是一回事：后者是持续的，这一下是一次
 * 离散的、他自己引起的状态变化。
 *
 * 队列那一半通常**不跟着变**：泵认领的是队首（执行顺序），而这里取的是提交时刻最大的
 * 那一项。只有队列恰好剩这一项时两半才先后各变一次，那时连跳两下——两下都落在底部，
 * 看不出差别。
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
 * `at` 是宿主给的提交时刻（`thinking-snapshot.ts` 里 `Date.now()` 生成一次），改序、
 * 插队、改文本、放行失败回填都保留它，因此它才是"最近说了什么"的那把尺。
 *
 * **撞上同一毫秒时用 id 决胜**，不让数组位置说了算：一旦按位置，"改序不改信号"这条
 * 不变式就只在所有时刻互不相同时成立——而数组位置正是用户改得动的那一样。
 *
 * **仍有一处会误跳**：删掉的正好是最新那一项时，这一位跟着变，视图会回一次底部。
 * 记在 change 的已知口子里——要治得让队列信封带上"这次变化是谁引起的"，那是另一件事。
 */
function latestQueued(queued: readonly QueuedItem[]): QueuedItem | undefined {
  return queued.reduce<QueuedItem | undefined>(
    (best, one) => (best === undefined || newerThan(one, best) ? one : best),
    undefined,
  );
}

function newerThan(one: QueuedItem, best: QueuedItem): boolean {
  return one.at > best.at || (one.at === best.at && one.id > best.id);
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
