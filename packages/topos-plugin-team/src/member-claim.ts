/**
 * 组合根 · **成员把团长叫醒**的那条认领源。
 *
 * ## 为什么走 `claim` 而不是新造一条路
 *
 * 一次运行今天的收场判据是「模型这一步不欠工具结果，且 `claim()` 交不出新输入」
 * （`loop/run.ts` 的 `runTurns`），而宿主给的是缺省的一次性源（`oneShotClaim`）——
 * 于是收场条件实际上是「模型不再调工具、也没人再说话」，**与"有没有人在替它干活"
 * 完全无关**。用户实测到的另一半就是这一条：团长说完话运行就结束了，成员的结论
 * 没有人回来看。
 *
 * 把「等成员」做成一个认领源，用的是**既有接缝**：
 *
 *  - 没有在飞成员时立刻交空表，**老路径一个字节不变**；
 *  - 有在飞成员时等到下一条落终态，然后交出一条模型可见的**唤醒事件**。
 *
 * `prepare()`（`loop/turn.ts`）会把认领到的输入落进会话日志，所以「模型可见即已记录」
 * 自动成立——**不需要在投影时拼任何东西**（design §7 那条推论）。
 *
 * ## 唤醒是信号，不是管道
 *
 * 正文只说「哪条工作项进了什么终态、去黑板按什么主题取」，**不含结论本身**。
 * D5 裁决了「成员的结论不走父子直连通道」，把结论塞进 `claim` 等于把那个收件箱
 * 换个名字重开一遍——而下一步自然就是"能不能让成员之间也用它"，n² 那条从这里漏。
 */
import type { ClaimSource, ModelVisibleEvent } from '@topos/core';
import type { MemberWakeupEvent } from '@topos/core/extension';
import { memberSettlement } from '@topos/plugin-work';

import type { MemberRegistry, MemberSettlement } from './member-registry.js';

/**
 * 一条唤醒的正文。
 *
 * 工作项终态的翻译**借 `work/settle.ts` 的 `memberSettlement`**，不在这里再写一遍：
 * 两处各写一份「`interrupted` 算什么」的映射，迟早会在某个边角说出不同的话，
 * 而说不同话这件事没有任何东西会报错。
 */
export function memberWakeupTextOf(settled: MemberSettlement): string {
  const onTree = memberSettlement(settled.workId, settled);
  const tail = onTree.reason === undefined ? '' : `\n它没有正常收尾，原因是：${onTree.reason}`;
  return (
    `成员「${settled.member}」已收场：工作项 ${settled.workId} 进了 ${onTree.status}。${tail}\n` +
    `结论不在这条通知里——用 blackboard_read 按 topic=${settled.workId} 去黑板取。`
  );
}

export function memberWakeupEvent(settled: MemberSettlement): MemberWakeupEvent {
  return {
    type: 'member.wakeup',
    text: memberWakeupTextOf(settled),
    member: settled.member,
    workItemId: settled.workId,
    status: settled.status,
  };
}

/**
 * 有人收场之后、把唤醒交给模型之前跑一次的钩子。**自动派发挂在这里**。
 *
 * 挂在这里而不是另起一条路，是因为这是整条链上**唯一**同时满足两件事的位置：知道"刚
 * 有谁收场"，并且还没把控制权交回模型。排在唤醒**之前**也是有意的——先把下一位派出去，
 * 团长这一轮醒来时看到的就是"某某回来了、某某已经接着开工了"，而不是隔一轮才动。
 *
 * **不许把认领拖下水**：钩子出问题最多是这一次没往下推，不该让一条已经回来的结论卡住。
 */
export type MemberSettledHook = (settled: readonly MemberSettlement[]) => Promise<void>;

/**
 * 把「等成员」接在**已有的**认领源后面。
 *
 * **先问原来那一份**：起始输入、宿主排的队都还是它说了算，等成员只在它交不出东西时
 * 才发生。反过来的话，用户在成员还没回来时说的下一句会被压在唤醒后面。
 *
 * 没给名册就原样返回原来那一份——**这是"老路径一个字节不变"的落点**。
 */
export function memberAwareClaim(
  base: ClaimSource,
  members: MemberRegistry | undefined,
  onSettled?: MemberSettledHook | undefined,
): ClaimSource {
  if (members === undefined) {
    return base;
  }
  return async (): Promise<readonly ModelVisibleEvent[]> => {
    const claimed = await base();
    if (claimed.length > 0) {
      return claimed;
    }
    const settled = await members.claimSettled();
    if (settled.length > 0 && onSettled !== undefined) {
      await onSettled(settled);
    }
    return settled.map(memberWakeupEvent);
  };
}
