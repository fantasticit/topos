import { fixedSessionOrder } from './fixed-session-order.js';
/**
 * **侧栏任务列表的顺序：最近创建的在最前。**
 *
 * 这件事此前是靠"把上游给的顺序反过来"表达的——`UiSession` 上没有时间字段，
 * 而宿主给的顺序是「内存里那些按创建先后，盘上恢复的那些按 id 字典序」。
 * 会话 id 是随机 uuid，于是任何一次全量重列（归档、切工作区、重连）都会把顺序
 * 打乱，用户看到的是刚建的任务掉到列表最下面。
 *
 * 现在时刻由宿主带上来（`HostSession.createdAt`），这一层按它排。
 */

/**
 * 按创建时刻从新到旧排。
 *
 * **两条降级路径，方向相反，各有各的道理：**
 *
 *  - **整份列表都没有时刻**时退回原来的做法（把上游顺序反过来）。这不是装饰：
 *    客户端可能连着一个旧版本的后台服务，那时一条时刻都不会有，而"新的在最上面"
 *    这条要求一字未变。
 *  - **个别条目没有时刻**时把它当成最新的。缺席在这一侧只有一种来路：这条会话
 *    是本地刚建的，后台服务还没把它列回来。它就是最新的那一条。
 */
export function byRecency<
  T extends {
    readonly createdAt?: number | undefined;
    readonly presentation?: { readonly pinned?: boolean | undefined } | undefined;
  },
>(sessions: readonly T[]): readonly T[] {
  // 先反转：没有任何时刻可用时，这一步的结果就是最终结果（与从前逐字一致）。
  return [...sessions].reverse().sort((left, right) => {
    const fixed = fixedSessionOrder(left, right);
    if (fixed !== 0 || left.presentation?.pinned) {
      return fixed;
    }
    if (left.createdAt === right.createdAt) {
      return 0;
    }
    if (left.createdAt === undefined) {
      return -1;
    }
    if (right.createdAt === undefined) {
      return 1;
    }
    return right.createdAt - left.createdAt;
  });
}
