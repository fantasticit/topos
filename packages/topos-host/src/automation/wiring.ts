/**
 * 定时任务在**桌面宿主上的装配**：把两个探针挂到某一个 `ToposHost` 上，以及把
 * `automationStoreFor` 收窄成"这个宿主的那一份"。
 *
 * ## 拆走了什么，为什么
 *
 * 状态四档、两句用户可见的话、`resolveSchedulerStatus`、系统时区读取、心跳读数与
 * store 的**造法**都已经搬进 `@topos/plugin-automation/node`——判据是 `design.md`
 * §1 那一条：**两个组合根需不需要同一份真相**。命令行同样要造 store、要答"后台服务
 * 在不在"、要读系统时区，留在这里的结果是那一路各写一份，也就是本仓被点名过的
 * "两套互不知情、契约只有一侧"。
 *
 * 留在这里的是**真正只有这个组合根才有的东西**：`ToposHost` 这个类型本身。两个探针
 * 的提供方按宿主实例挂，键就是它。
 *
 * ## 探针为什么是 `WeakMap` 而不是 `registry.services`
 *
 * `registry.services` 那张表的键是 core 的十个能力接缝，唯一真相在
 * `composition/seams.ts`，为一个宿主自己的东西往里塞第十一个键会让那份清单开始说谎。
 * 这里要的东西比接缝小得多——一个宿主实例上挂一个探针，`WeakMap` 就够，且宿主被
 * 回收时它跟着走。
 */
import {
  automationStoreFor as automationStoreForProcess,
  type AutomationDowntimeProbe,
  type AutomationSchedulerProbe,
  type AutomationStore,
} from '@topos/plugin-automation/node';

import type { ToposHost } from '../host.js';

const PROBES = new WeakMap<ToposHost, AutomationSchedulerProbe>();

/**
 * 装一个后台服务探针，返回撤销它的句柄。
 *
 * 撤销时**只撤自己那一个**（换成别人的之后再撤不该把别人的删掉），与
 * `registry.services` 的 `register` 返回 disposer 是同一条规矩。
 */
export function provideAutomationScheduler(
  host: ToposHost,
  probe: AutomationSchedulerProbe,
): () => void {
  PROBES.set(host, probe);
  return () => {
    if (PROBES.get(host) === probe) {
      PROBES.delete(host);
    }
  };
}

export function automationSchedulerProbeFor(host: ToposHost): AutomationSchedulerProbe | undefined {
  return PROBES.get(host);
}

/**
 * 探针抛出来的那条错往哪写。**这一份是三个调用点共用的**——控制面、模型工具那条路、
 * 诊断导出各有一处，措辞各写一份必然漂开，而漂开的现象是同一件事在日志里长出三个名字。
 *
 * `resolveSchedulerStatus` 对探针抛的错是吞掉后降级，降级那句话（`SCHEDULER_SILENT`）
 * 又指着「设置 → 诊断」。**不配这个出口，那句指路指向的就是一片空白**：错既没落盘、
 * 也没进诊断包，用户与排障的人手里都没有任何可照着修的东西。
 */
export function reportSchedulerProbeFailure(error: unknown): void {
  process.stderr.write(`[topos-host] 询问后台服务状态失败：${String(error)}\n`);
}

const DOWNTIMES = new WeakMap<ToposHost, AutomationDowntimeProbe>();

/** 装一个「应用最后一次运行到什么时候」的读数，返回撤销它的句柄（与探针同一条规矩）。 */
export function provideAutomationDowntime(
  host: ToposHost,
  probe: AutomationDowntimeProbe,
): () => void {
  DOWNTIMES.set(host, probe);
  return () => {
    if (DOWNTIMES.get(host) === probe) {
      DOWNTIMES.delete(host);
    }
  };
}

export function automationDowntimeFor(host: ToposHost): AutomationDowntimeProbe | undefined {
  return DOWNTIMES.get(host);
}

/**
 * 这个宿主的那一份 store。
 *
 * **薄封装，不是第二个缓存**：它把宿主拆成插件包认得的那两样（数据根与用户），
 * 缓存仍然只有插件包里那一份。多缓一层的后果不是多占内存，是 `claimRun` 的进程内
 * 串行队列会有两条——而那条队列正是"同一个窗口只认领得到一次"今天唯一的依据。
 */
export function automationStoreFor(host: ToposHost): AutomationStore {
  return automationStoreForProcess(host.process, host.userId);
}
