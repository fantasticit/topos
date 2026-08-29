/**
 * 自动化任务在宿主上的**装配**：把 `DocStore` / `EventStore` / 墙钟 / 缺省时区凑成
 * `createAutomationStore` 的入参，并回答「今天有没有东西会真的执行这些任务」。
 *
 * 存储层与调度层都刻意不认识宿主（一个只收 store，一个只收读数），本文件是它们与
 * `ToposHost` 之间**唯一**的接线处。
 *
 * ## 一、缺省时区由宿主定，且只在这一处读
 *
 * `AutomationStoreOptions.defaultTimeZone` 是必填的，理由写在那个字段上：存储层在
 * 自己内部读一次 `Intl.DateTimeFormat().resolvedOptions().timeZone`，会让**同一份文档
 * 在两台机器上解析成两条不同的任务**，而分歧不以任何形式现形。
 *
 * 于是那个决定落在这里——`hostAutomationTimeZone()` 是全仓唯一读系统时区的地方，
 * 别处要这个值就调它，不要再读一次。取到的值会**参与落盘**（`store.ts` 的
 * `readTimeZone` 补上之后写回文档），所以"没写时区"这件含糊事只有一次机会存在：
 * 第一次保存之后，那份文档换台机器读到的仍是同一个时区。
 *
 * 取不到时退到 `UTC` 而不是抛错：一台连时区都报不出的机器上，让整个「定时任务」页
 * 打不开，比让它按一个明写在文档里的 UTC 跑要糟。
 *
 * ## 二、「后台服务在不在」是一个**接缝**，不是一个常量
 *
 写这一段时 daemon 还没落地，"有没有东西会到点执行这些任务"曾经恒为否。把 `false`
 * 写死在这里有两个坏处：daemon 落地那天要回来改这一层；而在那之前，"没有后台服务"与
 * "后台服务停了"在协议上根本表达不出区别。
 *
 * 做法照抄本仓唯一一个把「能力外置」做对了的样板（`preview.seam`）：**定义在这里、
 * 提供方由组合根装、缺省一个都不接、不接的结果是一档明确的降级而不是错误**。
 *
 * **那一天已经到了，而本文件一行都没改**——这正是这个形状买到的东西：
 * `main.ts` 的 `provideAutomationScheduler(host, automationSchedulerProbeFrom(...))`
 * 装上探针，调度主循环（`@topos/plugin-automation` 的 `loop.ts`）真的在推进。
 * `unavailable` 今天仍然
 * 是**推导出来的**（没有提供方），只不过桌面宿主上不再走到它——命令行那一路仍然走，
 * 而那是对的：那个进程里确实没有后台服务。
 *
 * **不走 `registry.services`**：那张表的键是 core 的十个能力接缝，唯一真相在
 * `composition/seams.ts`，为一个宿主自己的东西往里塞第十一个键会让那份清单开始说谎。
 * 这里要的东西比接缝小得多——一个宿主实例上挂一个探针，`WeakMap` 就够，且宿主被回收
 * 时它跟着走。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { automationRunsDirSegments, type AutomationRunRecord } from '@topos/plugin-automation';

import { daemonHeartbeatPath, parseHeartbeat } from '../health/record.js';
import type { ToposHost } from '../host.js';

import { createAutomationStore, type AutomationStore } from '@topos/plugin-automation/node';

/**
 * 后台服务这一刻的处境。
 *
 * 四档，**`unavailable` 与 `stopped` 必须分得开**（tasks §1.4 要求 `status` 区分
 * "没在跑"与"在跑但不健康"，而"这个版本压根没有这东西"是它们之外的第三种）：
 *
 * - `unavailable`——本进程没有后台服务这个东西。今天恒是这一档。
 * - `stopped`——有，但此刻没在运行。
 * - `running`——在运行，且自认健康。
 * - `unhealthy`——在，但答不上来或自认不健康。**探针出任何岔子都落在这一档**，
 *   不许落回 `running`：无人值守的场景里，"我以为它在跑"是最贵的那种错。
 */
export type AutomationSchedulerState = 'unavailable' | 'stopped' | 'running' | 'unhealthy';

export interface AutomationSchedulerStatus {
  readonly state: AutomationSchedulerState;
  /**
   * 这一档的理由，**一句可以直接摆给用户看的话**。
   *
   * 与 `CapabilityState.pinned` 同一个路子：状态自己带着理由，界面不必为每一档
   * 各写一份说辞，也就不会出现两处说法不一致。
   */
  readonly detail: string;
}

/** 问一次后台服务。**由组合根提供**；没有提供方是正常形态，不是缺失。 */
export type AutomationSchedulerProbe = () =>
  AutomationSchedulerStatus | Promise<AutomationSchedulerStatus>;

/**
 * 没有提供方时的那一档。
 *
 * ## 从前那句话是假的，改掉它是本轮的一部分
 *
 * 原文是「**当前版本尚未提供后台服务**，定时任务可以创建和保存，但不会自动执行」。
 * 后台服务早就提供了——`main.ts` 装着探针、调度主循环真的在推进。这个文件的头部
 * 第二节自己都写着「那一天已经到了」，而这句 detail 没跟上。
 *
 * ## 这一档的语义是「**本进程**没装探针」，不是「本机没在跑」
 *
 * 触发条件是 `resolveSchedulerStatus` 里 `probe === undefined`，而探针只在装了它的
 * 那个组合根里有。桌面宿主装了，命令行没装——**所以今天走到这一档的实际上只有命令
 * 行那一路，而那是对的：那个进程里确实没有后台服务。**
 *
 * 于是措辞**不许替另一个进程回答**。写成"本机后台服务未运行、请启动它"的话，一个
 * 正开着桌面应用的用户会在命令行里读到一句关于自己机器的假话——那与它要修的那句
 * 错误同类，只是方向相反。
 *
 * ## 三段式里的"下一步"指向一条真的执行得了的命令
 *
 * 按 `rules/user-facing-copy.md`：发生了什么 / 为什么 / 接下来做什么。末段给
 * `topos daemon status` 而不是 `topos daemon start`——**此刻还不知道它在不在跑**，
 * 叫人去启动一个可能已经在跑的东西，是在让他执行一个可能毫无意义的动作。
 */
const SCHEDULER_ABSENT: AutomationSchedulerStatus = {
  state: 'unavailable',
  detail:
    '本进程不执行定时任务，它们由本机的后台服务执行；' +
    '后台服务随桌面应用启动，也随它退出而停止。' +
    '请使用 topos daemon status 查看它此刻是否在运行。',
};

/**
 * 探针答不上来时的那一档。三段式：发生了什么 / 为什么 / 下一步。
 *
 * **这一句只有这一份，`health/probe.ts` 读的就是这个常量。** 从前那边另抄了一份，
 * 前半句逐字相同、后半句已经分叉（这边写「请重启应用」，那边写「请退出并重新打开
 * 应用」），而 `probe.ts` 自己的注释说这两处是"同一件事的两层保险"——同一件事在
 * 屏幕上有两种说法，用户读到哪一种取决于是哪一层先答不上来，没有任何一处说得出
 * 为什么。抄两份的东西不会被改两份（与 `errors.ts` 的 `failWorkspace` 同一条裁决）。
 *
 * 统一取「请退出并重新打开应用」：本轮其余各处（`health/verdict.ts` 的那几档、
 * `bootstrap-credential.ts` 的 `FAILURE_MESSAGES`）用的都是这一句，而"重启应用"
 * 与"重启计算机"在中文里差着一个字，读的人分不清要重开哪一个。
 */
export const SCHEDULER_SILENT: AutomationSchedulerStatus = {
  state: 'unhealthy',
  detail:
    '无法获取后台服务的运行状态，因此定时任务是否会按时执行当前无法确认。' +
    '请退出并重新打开应用后重试；若状态仍无法获取，请在「设置 → 诊断」中查看运行环境检查结果。',
};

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

/** 把探针（或它的缺席）翻成一档状态。**任何岔子都不会翻成 `running`。** */
export async function resolveSchedulerStatus(
  probe: AutomationSchedulerProbe | undefined,
): Promise<AutomationSchedulerStatus> {
  if (probe === undefined) {
    return SCHEDULER_ABSENT;
  }
  try {
    return await probe();
  } catch {
    return SCHEDULER_SILENT;
  }
}

// ---------------------------------------------------------------------------
// 「应用最后一次运行到什么时候」
// ---------------------------------------------------------------------------

/**
 * 空白区间的起点：**应用最后一次运行到的那个时刻**。
 *
 * 它是 `@topos/plugin-automation` 的 `missed.ts` 推导"错过了几次"的唯一输入，来源是心跳记录的
 * `beatEpochMs`（`health/record.ts`）——那份文件是后台服务写的，它一死文件就停在
 * 最后一拍上。
 */
export interface AutomationDowntime {
  readonly lastAliveEpochMs: number;
}

/**
 * 取一次这个读数。**由组合根提供；没有提供方是正常形态，不是缺失。**
 *
 * 形状与 `AutomationSchedulerProbe` 一致，理由也一致（`preview.seam` 的样板）：
 * 定义在这里、提供方由组合根装、缺省一个都不接、不接的结果是**那一格整个缺席**
 * 而不是一个 0。0 的意思是"一次都没错过"，那是一句凭空的好消息。
 */
export type AutomationDowntimeProbe = () => AutomationDowntime | undefined;

const DOWNTIMES = new WeakMap<ToposHost, AutomationDowntimeProbe>();

/** 装一个读数，返回撤销它的句柄。撤销时**只撤自己那一个**（与探针同一条规矩）。 */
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
 * 从盘上那份心跳里把「最后一次活着」取出来，**并在这一刻就冻住**。
 *
 * ## 为什么是"捕获"而不是"每次去读"
 *
 * 后台服务起来之后**第一件事就是拍一拍**（`startHeartbeat` 里那句"起来就先写一拍"）。
 * 也就是说，等到 `automation.list` 被调的时候，盘上那份心跳记的已经是**本次运行**的
 * 时刻了——"上一次运行到哪"这个问题那时再也答不出来，而现读现算得到的会是一个恒等于
 * "刚刚"的起点，于是错过次数恒为 0：一句每次都说得出口、每次都是假的好消息。
 *
 * 所以这个函数要在**起心跳之前**被调一次，把上一次运行留下的那个时刻拿在手里。
 * 读不到、或者读不回来，都是 `undefined`——**"不知道"不许被翻成"零次"**。
 */
export function captureAutomationDowntime(home: string): AutomationDowntimeProbe {
  const captured = lastAliveIn(home);
  return () => captured;
}

function lastAliveIn(home: string): AutomationDowntime | undefined {
  let text: string;
  try {
    text = readFileSync(daemonHeartbeatPath(home), 'utf8');
  } catch {
    /*
     * 文件不在与读不动（权限、IO）在这里是同一档：两种情形下「应用最后一次运行到
     * 什么时候」都没有答案。**这两件事的区别归 `health/probe.ts` 管**（它必须分开，
     * 因为一个说"没在跑"、一个说"不知道"，下一步不一样）；本函数的下游只有一个
     * 分支——有起点就推导，没有就那一格缺席。
     *
     * **"文件不在"现在是罕见形态，不是常态。** 从前正常收场会把它删掉，于是每关一次
     * 应用都会走到这里；现在收场留下一份 `lifecycle: 'closed'` 的终局记录
     * （`health/heartbeat.ts`），走到这里的只剩"第一次运行"与"数据根被清过"。
     */
    return undefined;
  }
  const record = parseHeartbeat(text);
  return record === undefined ? undefined : { lastAliveEpochMs: record.beatEpochMs };
}

/** **全仓唯一读系统时区的地方**（理由见文件头第一节）。 */
export function hostAutomationTimeZone(): string {
  const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return typeof resolved === 'string' && resolved !== '' ? resolved : 'UTC';
}

/**
 * 一个宿主一份 store。
 *
 * 缓存不是为了省那点开销，是为了让 `claimRun` 的进程内串行队列**只有一条**：每次调用
 * 现造一个的话，两次并发认领会各自排在自己的空队列后面，而那条队列正是"同一个窗口
 * 只认领得到一次"今天唯一的依据（`store.ts` 文件头第二条）。
 */
const STORES = new WeakMap<ToposHost, AutomationStore>();

export function automationStoreFor(host: ToposHost): AutomationStore {
  const cached = STORES.get(host);
  if (cached !== undefined) {
    return cached;
  }
  const store = createAutomationStore({
    docs: host.process.docs,
    runs: host.process.storage.createEventStore<AutomationRunRecord>(
      path.join(host.process.home, ...automationRunsDirSegments(host.userId)),
    ),
    userId: host.userId,
    now: Date.now,
    defaultTimeZone: hostAutomationTimeZone(),
  });
  STORES.set(host, store);
  return store;
}
