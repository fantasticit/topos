/**
 * **配置的上下文上限对不对，端点其实已经回答过了。**
 *
 * ## 这一条是被实测逼出来的
 *
 * 用户在模型档案里把上下文窗口填成 `10000`，而那个模型的真实窗口是 1,048,576——
 * 差一百倍。后果是连锁的，而且**没有任何一处说话**：
 *
 * - 8000 token（阈值 0.8）就触发压缩，可实际用量离真上限还有 0.8%；
 * - 于是每一步都在压缩、每一步都在发"接近上限"的警告；
 * - 而端点这一侧一直在如实回报「这次请求我吃了 13,423 个输入 token 并且成功了」。
 *
 * 两个数字**摆在同一份日志里互相矛盾**，却谁都没看它们一眼。用户看到的是一个不停
 * 折叠自己历史、不停喊快满了的 agent，而根因只是一个填错的数字。
 *
 * ## 判据是硬的，不是启发式
 *
 * 端点**成功处理**过的输入 token 数，不可能超过它真实的上下文窗口——那是物理约束，
 * 不是经验规律。所以：
 *
 * > 实测 `inputTokens` > 配置上限 ⟹ 配置上限一定填小了。
 *
 * 零误报。反过来不成立（没超过不代表填对了），所以这里只报这一个方向。
 *
 * ## 为什么不去猜正确的值
 *
 * 与"不内置模型名 → 上限表"同一条裁决（`pressure.ts` 的文件头写着为什么）：猜出来的
 * 上限会在换模型那天静默过期，而过期的上限比没有上限更危险。这里能说的只有
 * **"你那个数至少得比 N 大"**——N 是端点已经吃下去过的量，那是事实不是推断。
 */
import type { SessionEvent } from '@topos/core';
import type { StoredRecord } from '@topos/core';

/** 判定结果。**`undefined` 即没有发现矛盾**，不是"没检查"。 */
export interface LimitContradiction {
  /** 配置里写的那个数。 */
  readonly configured: number;
  /** 端点**成功吃下去过**的最大输入 token 数。真实窗口至少有这么大。 */
  readonly observed: number;
}

/** 留痕码。结构化，消费者据它分流，不必匹配文案。 */
export const LIMIT_CONTRADICTED_CODE = 'topos.context.limit-contradicted';

/**
 * 扫日志找矛盾。
 *
 * **只认成功的那些运行**：失败的那次可能正是因为撞了上限而被端点拒绝，它报的
 * `inputTokens` 说明不了"端点吃得下这么多"。`interrupted` 同理——中止发生在
 * 哪一步是不确定的，那个用量对应的请求未必真的被端点接受过。
 */
export function limitContradictionOf(
  records: readonly StoredRecord<SessionEvent>[],
  configured: number,
): LimitContradiction | undefined {
  let observed = 0;
  for (const record of records) {
    const event = record.value;
    if (event.type !== 'run.settled' || event.status !== 'ok') {
      continue;
    }
    observed = Math.max(observed, event.usage.inputTokens ?? 0);
  }
  return observed > configured ? { configured, observed } : undefined;
}

/**
 * 这句话要说清三件事：**发生了什么、凭什么这么说、该去改哪儿**。
 *
 * 只说"上限可能不对"是没用的——用户不知道那个数在哪儿填，也不知道该填多少。
 *
 * **第二人称一律用「您」**（`rules/user-facing-copy.md` 裁决一）。
 */
export function limitContradictionMessage(found: LimitContradiction): string {
  return (
    `模型档案里的上下文窗口填的是 ${found.configured.toLocaleString('en-US')} token，` +
    `但这条会话里已经有一次请求成功吃下了 ${found.observed.toLocaleString('en-US')} token` +
    '——**端点吃得下的量不可能超过它真实的窗口**，所以那个数填小了。' +
    '照它算出来的"接近上限"与自动压缩全都是误报，而压缩会真的折叠掉您的历史。' +
    '到「设置 → 模型」里把这个档案的上下文窗口改成模型的实际值。'
  );
}
