/**
 * **命令行这一侧的调度器探针**：后台服务此刻的处境，翻成「定时任务」那一侧的四档。
 *
 * ## 为什么它单独一个文件，而不是写在两个调用点里
 *
 * 它有两个调用者，而且两个必须给出同一个答案：
 *
 *  - 模型手里那四件工具的回执（`runtime-plugin-wiring.ts` 递下去的 `scheduler`）；
 *  - `topos automation list` 那一行（`automation.ts`）。
 *
 * 各写一遍的下场本仓已经见过一次（`SCHEDULER_SILENT` 曾经被抄成两份，前半句逐字相同、
 * 后半句分叉），而这一次分岔的现象更难查：模型被告知"后台服务在跑"，用户在同一台
 * 机器上敲 `topos automation list` 读到"未在运行"，两句话都出自本产品。
 *
 * ## 判据一个字都不自己写
 *
 * 记录格式与三档判定在 `@topos/core/health`（`readDaemonHealth` 那一层已经把本进程
 * 的墙钟与 pid 判据接上了，见 `daemon-records.ts`）；三档翻四档、以及每一档该对用户
 * 说什么，在 `@topos/plugin-automation` 的 `node/health.ts`——**两个组合根引的是同
 * 一份**。本文件只做把它们接上的那一下。
 *
 * ## 它产不出 `unavailable`，而那正是接上它的全部意义
 *
 * 那一档的语义是「**本进程**没装探针」（`wiring.ts` 的 `SCHEDULER_ABSENT`）。命令行
 * 从前走的就是它——那时候这句话是对的。装上之后这一路走真判定，回答的是"这台机器上
 * 后台服务到底在不在跑"，而不再是"我这个进程里没有这东西"。
 */
import type {
  AutomationSchedulerProbe,
  AutomationSchedulerStatus,
} from '@topos/plugin-automation/node';
import { automationSchedulerStatusOf } from '@topos/plugin-automation/node';

import {
  daemonRecordPathsOf,
  readDaemonHealth,
  type DaemonHealthOptions,
} from './daemon-records.js';

/** 问一次。**同步**，理由与 `readDaemonHealth` 一字不差：读的是一个几百字节的小文件。 */
export function automationSchedulerStatusFor(
  home: string,
  options: DaemonHealthOptions = {},
): AutomationSchedulerStatus {
  return automationSchedulerStatusOf(readDaemonHealth(daemonRecordPathsOf(home), options));
}

/**
 * 装配点要的那个形状：**一个每次现问的闭包**，不是当场取到的一份读数。
 *
 * 后台服务可能在这次会话开着的过程中起来或退出，而工具贡献在装配那一刻就求值了。
 * 当场取一份的话，一个开着会话、中途启动了后台服务的用户会一直读到"未在运行"——
 * 一句每次都说得出口、而且已经不成立的坏消息。
 */
export function automationSchedulerProbeFor(
  home: string,
  options: DaemonHealthOptions = {},
): AutomationSchedulerProbe {
  return () => automationSchedulerStatusFor(home, options);
}
