/**
 * 工作项插件交给平台的**派生运行扩展**（`AgentInstallation`，插件公共 API）：
 *
 *  - `prepare`：起跑前先把本次运行记成本会话活着的运行、重发清单卡与活动行，停在进行中的
 *    本会话项随之重新转（`topos-work-card-settled-state` 裁决 6，与 `settle` 对称）；再收孤儿
 *    工作项——**不给 `lifecycleId` 即不收**（分不清孤儿与在跑的活）。其中任何一步抛错，先撤销记活
 *    再上抛（见 `undoBegin`）。回收此前是 core 的
 *    `BUILTIN_AGENT_EXTENSIONS` 三条之一；用的是**本次运行那一份**存储，写入因此照常发 `work.delta`。
 *  - `settle`：运行收场、终态之前重发本会话的清单卡，没人在做的项随之停转
 *    （`topos-work-card-settled-state`）。只要配了工作项面就装，与 `lifecycleId` 无关。
 *
 * 从 `runtime.ts` 拆出来是因为那个文件到了行数上限。
 */
import type { AgentExtension, RunContext } from '@topos/core';

import { beginWorkPresentation, settleWorkPresentation } from './presenter.js';
import { reclaimOrphanWork } from './reclaim.js';
import {
  ORPHAN_RECLAIM_FAILED_CODE,
  workConfigOf,
  workStoreFor,
  type WorkHostConfig,
} from './runtime.js';
import { messageOf } from './error-message.js';

/**
 * 起跑之前先收掉上一个实例留下的孤儿工作项。
 *
 * **顺序有意如此：先回收，再干活。** `layer-busy` 认的是 `in_progress`，一批没人收场
 * 的孤儿会挡住新项，而现象是「模型建了个项，说有人占着位，但那个人早就不在了」。
 *
 * **挡住的到底是谁，两档不同**（`gates.ts` 的 D4）：没有实例身份的孤儿挡的是**同一层**；
 * 而带 `ref` 的（成员项）完全退出层锁，它挡的是**那一位**——且 `busyPeer` 扫的是整份
 * 索引，因此那一位在**整个工作区范围**内一件新活都接不了。后一种更隐蔽：同层其余项
 * 照常推进，屏幕上只有那一位恒显示"未开始"。
 *
 * **不传 `jobs`。** 孤儿按定义握在**别的**实例手里，那些进程随那个实例一起没了，
 * 本进程没有可掐的东西；而本进程刚起来，自己的 `JobManager` 里本来就是空的。
 * 真正需要掐进程的是级联取消那条路，现在由执行体注册表的 `cancel` 回答。
 *
 * **失败不挡起跑。** 回收是清理，不是前提；一次写入被拒不该让这次运行起不来。
 */
async function reclaimOrphans(
  run: RunContext,
  config: WorkHostConfig,
  lifecycleId: string,
): Promise<void> {
  const store = workStoreFor(run, config);
  if (store === undefined) {
    return;
  }
  const notify = (message: string): void => {
    config.events?.({ type: 'notice', level: 'warn', code: ORPHAN_RECLAIM_FAILED_CODE, message });
  };
  try {
    await reclaimOrphanWork({
      store,
      lifecycleId,
      onFailure: (failure) => {
        notify(`回收孤儿工作项 ${failure.workId} 失败：${failure.message}`);
      },
    });
  } catch (error) {
    notify(`回收孤儿工作项整批失败，本次运行照常起跑：${messageOf(error)}`);
  }
}

/**
 * `prepare` 半途失败时撤销记活。core 对抛错的那一条不调 `settle`（「`prepare` 成功 ⇒ `settle` 必被调」
 * 只覆盖成功的），不撤销的话这次运行永远留在活着的运行里，本会话停在进行中的项从此一直转。
 *
 * 撤销靠 `settle` 本身：它先把运行移出活着的运行、再发帧，所以发帧再抛错时撤销也已生效。
 * 那个错误不再上抛——它与刚才让 `prepare` 失败的多半是同一个事件出口，上抛的只是原错误。
 */
async function undoBegin(settle: () => Promise<void>): Promise<void> {
  try {
    await settle();
  } catch {
    // 见上：撤销已在发帧之前生效。
  }
}

/** 派生运行扩展本身：见文件头。 */
export function workAgentExtension(): AgentExtension {
  return ({ run, config }) => {
    const work = workConfigOf(config);
    if (work === undefined) {
      return undefined;
    }
    const { lifecycleId } = work;
    const settle = () => settleWorkPresentation(run, config.events);
    const prepare = async (): Promise<void> => {
      try {
        beginWorkPresentation(run, config.events);
        if (lifecycleId !== undefined) {
          await reclaimOrphans(run, config, lifecycleId);
        }
      } catch (error) {
        await undoBegin(settle);
        throw error;
      }
    };
    return { settle, prepare };
  };
}
