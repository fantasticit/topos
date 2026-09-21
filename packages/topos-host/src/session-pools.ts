/**
 * 由宿主持有的长生命周期执行资源：在飞成员名册、长驻进程与记忆候选整理控制器。
 *
 * ## 为什么它们住在同一个文件里
 *
 * 不是为了省一个文件。前两样是同一条骨架规矩的两个实例（「生命周期挂在作用域上，
 * 引用只许向上」），而它们之间那条**不对称**是一个必须写在一处、否则必然被写错的
 * 设计决定：
 *
 * | | 用户按停 | 会话归档 | 宿主收场 |
 * |---|---|---|---|
 * | 在飞成员 | **掐** | 掐 | —— |
 * | 长驻进程 | **不掐** | 收走 | 收走 |
 *
 * 成员执行的是**这次任务**的一部分，「这件事别干了」当然连它一起停；长驻进程的全部
 * 意义就是**活过这一轮**，按停时一并收走，用户每按一次停就顺手关掉自己的开发服务器，
 * 而屏幕上没有任何一处说得出为什么。两个池子分居两处时，下一个人补收场路径只会照着
 * 邻居抄一遍。记忆候选控制器挂在宿主而不是运行上，则是为了让下一轮能取消上一轮留下的整理。
 *
 * ## 长驻进程的**按会话**索引的池子
 *
 * ## 为什么是会话，两个答案里选了哪一个
 *
 * 一条 `pnpm dev` 显然不能挂在**运行**上——那正是本次要修的 bug（每一轮收场都会把它
 * 收走）。剩下两个答案都自圆其说：
 *
 *  - **挂会话**（本文件）：用户关掉（归档）会话，他的服务跟着没。
 *  - **挂工作区**：服务活过会话，但此后**没有任何人认得它**——新会话里模型看不到它的
 *    id，界面上没有它的位置，宿主一重启连句柄都没了。于是"数得清、杀得掉"当场不成立，
 *    而一条数不清的长驻进程比一个被关掉的服务器贵得多。
 *
 * 选了会话，代价如实写在上面那一行。形状照 `@topos/plugin-team` 的 `MemberRegistryPool`
 * 抄——那一份是被用户实测逼出来的（「主会话会主动停止，导致派出去的成员全部被杀了」），
 * 而这里要守的是同一条骨架规矩：**生命周期挂在作用域上，引用只许向上**。
 *
 * ## 掐它的入口刻意只有两处
 *
 * **会话归档**与**宿主收场**。用户按停（`interruptSession`）**不在其中**，这是一条
 * 决定不是遗漏：按停的语义是「这一轮别干了」，而后台进程的全部意义就是活过这一轮。
 * 把它一并掐掉，用户每按一次停就会顺手关掉自己的开发服务器，而屏幕上没有任何一处
 * 说得出为什么。成员那一边相反（按停要连带掐），因为成员执行的是这次任务的一部分。
 */
import { createBackgroundProcesses, type BackgroundProcesses } from '@topos/core';
import { createMemberRegistryPool, type MemberRegistryPool } from '@topos/plugin-team';

import {
  createMemoryProposalExecutionPool,
  type MemoryProposalExecutionPool,
} from './memory-work.js';

export type { MemberRegistryPool };

export interface BackgroundPool {
  /** 这条会话的那一份。**同一条会话必须拿到同一个实例**，否则两边各记一本账。 */
  of(sessionId: string): BackgroundProcesses;
  /**
   * 这条会话**有没有**那一份，没有就是 `undefined`。**只读，绝不新建。**
   *
   * 它与 {@link of} 的差别不是省一次分配：控制面那条只读查询
   * （`background-rpc.ts` 的 `session.background.list`）由界面按秒问，而 `of` 是
   * "没有就新建"——拿 `of` 去应付它，等于每问一条没跑过后台进程的会话就在宿主里留下
   * 一条**永不回收**的空记录（`drop` 只在归档时走，而这些会话多半永远不归档）。
   * 两种实现的返回值一模一样，因此这件事在返回值上看不出来，只能由结构挡住。
   */
  peek(sessionId: string): BackgroundProcesses | undefined;
  /** 会话没了：先把它起的每一条收走，再换一份新的。返回**真的收了谁**。 */
  drop(sessionId: string): readonly string[];
  /** 宿主收场：全部收走。留下来的会是没有任何人认得的孤儿进程。 */
  dropAll(): void;
}

export interface SessionPools {
  readonly members: MemberRegistryPool;
  readonly background: BackgroundPool;
  readonly memoryProposals: MemoryProposalExecutionPool;
  close(): void;
}

/**
 * 一条会话没了：两边都要收。**这一条是唯一的收场入口**——分两处写的话，下一个人
 * 补了一边忘了另一边，而忘掉的那一边是静默的（成员继续烧钱，或进程继续占端口）。
 */
export function dropSessionPools(pools: SessionPools, sessionId: string, reason: string): void {
  pools.members.drop(sessionId, reason);
  pools.background.drop(sessionId);
}

export function createSessionPools(): SessionPools {
  const background = createBackgroundPool();
  const memoryProposals = createMemoryProposalExecutionPool();
  return Object.freeze({
    members: createMemberRegistryPool({
      /*
       * 成员超时的留痕走 stderr，**不走帧**：墙钟上限到点的那一刻多半没有活着的运行，
       * 借一个已经 `dropJournal` 掉的 journal 发帧，正是「迟到帧带着旧 `runId` 挤进
       * 下一轮」那条已证实的泄漏。而这条痕不能省——收场条件改成「模型说完了且派出去
       * 的人都回来了」之后，一个挂死的成员会把整条会话拖在"运行中"上，屏幕上只剩一个
       * 转了很久的圈。
       */
      onTimeout: (sessionId, entry, timeoutMs) => {
        process.stderr.write(
          `[topos-host] 会话 ${sessionId} 的成员 ${entry.member}（工作项 ${entry.workId}）` +
            `跑了超过 ${String(timeoutMs)}ms 还没收场，已按墙钟上限掐掉。\n`,
        );
      },
    }),
    background,
    memoryProposals,
    close: () => {
      background.dropAll();
      memoryProposals.cancelAll(new Error('宿主已停止。'));
    },
  });
}

function createBackgroundPool(): BackgroundPool {
  const pools = new Map<string, BackgroundProcesses>();
  return Object.freeze({
    of(sessionId: string): BackgroundProcesses {
      const found = pools.get(sessionId);
      if (found !== undefined) {
        return found;
      }
      const made = createBackgroundProcesses();
      pools.set(sessionId, made);
      return made;
    },
    peek(sessionId: string): BackgroundProcesses | undefined {
      return pools.get(sessionId);
    },
    drop(sessionId: string): readonly string[] {
      const killed = pools.get(sessionId)?.killAll() ?? [];
      pools.delete(sessionId);
      return killed;
    },
    dropAll(): void {
      for (const sessionId of [...pools.keys()]) {
        pools.get(sessionId)?.killAll();
      }
      pools.clear();
    },
  });
}
