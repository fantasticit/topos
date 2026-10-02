/**
 * 定时任务在**组合根那一侧**要用的几样东西：一份 store 怎么造、后台服务此刻的处境
 * 怎么问、系统时区从哪读、以及"应用最后一次运行到什么时候"。
 *
 * 它从 `@topos/host` 的 `automation/wiring.ts` 拆过来（`design.md` §2 那条"接缝定义
 * vs 装配"）。留在宿主的是**装配本身**：两个探针的 `WeakMap`（键是 `ToposHost`，那是
 * 宿主自己的类型）与 `main.ts` 里的接线。搬过来的是**两个组合根都要的那一半**——
 * 命令行也要造 store、也要答"后台服务在不在"、也要读系统时区。
 *
 * ## 一、缺省时区由组合根定，且只在这一处读
 *
 * `AutomationStoreOptions.defaultTimeZone` 是必填的，理由写在那个字段上：存储层在
 * 自己内部读一次 `Intl.DateTimeFormat().resolvedOptions().timeZone`，会让**同一份文档
 * 在两台机器上解析成两条不同的任务**，而分歧不以任何形式现形。
 *
 * 于是那个决定落在这里——`automationTimeZone()` 是全仓唯一读系统时区的地方，别处要
 * 这个值就调它，不要再读一次。取到的值会**参与落盘**（`store.ts` 的 `readTimeZone`
 * 补上之后写回文档），所以"没写时区"这件含糊事只有一次机会存在：第一次保存之后，
 * 那份文档换台机器读到的仍是同一个时区。
 *
 * 取不到时退到 `UTC` 而不是抛错：一台连时区都报不出的机器上，让整个「定时任务」页
 * 打不开，比让它按一个明写在文档里的 UTC 跑要糟。
 *
 * ## 二、「后台服务在不在」是一个**接缝**，不是一个常量
 *
 * 做法照抄本仓唯一一个把「能力外置」做对了的样板（`preview.seam`）：**定义在这里、
 * 提供方由组合根装、缺省一个都不接、不接的结果是一档明确的降级而不是错误**。
 *
 * 桌面宿主装得上（`main.ts` 的 `provideAutomationScheduler(host,
 * automationSchedulerProbeFrom(...))`，调度主循环真的在推进）；命令行那一路今天走的
 * 仍是 `unavailable`，**而那是对的**：那个进程里确实没有后台服务。
 *
 * **不走 `registry.services`**：那张表的键是 core 的十个能力接缝，唯一真相在
 * `composition/seams.ts`，为一个能力块自己的东西往里塞第十一个键会让那份清单开始
 * 说谎。这里要的东西比接缝小得多。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { ProcessContext } from '@topos/core';
import { daemonHeartbeatPath, parseHeartbeat, type HealthVerdict } from '@topos/core/health';

import { automationRunsDirSegments, type AutomationRunRecord } from '../types.js';

import { createAutomationStore, type AutomationStore } from './store.js';
import { automationHealthVerdictOf, automationSchedulerStatusOf } from './health.js';
import type { SchedulerProgressReading } from './scheduler-progress.js';
import { createFileAutomationMutationCoordinator } from './task-mutation-coordinator.js';

/**
 * 后台服务这一刻的处境。
 *
 * 四档，**`unavailable` 与 `stopped` 必须分得开**（`status` 要区分"没在跑"与"在跑但
 * 不健康"，而"这个进程压根没有这东西"是它们之外的第三种）：
 *
 * - `unavailable`——**本进程**没装探针。命令行那一路走的就是这一档。
 * - `stopped`——有，但此刻没在运行。
 * - `running`——在运行，且自认健康。
 * - `unhealthy`——在，但答不上来或自认不健康。**探针出任何岔子都落在这一档**，
 *   不许落回 `running`：无人值守的场景里，"我以为它在跑"是最贵的那种错。
 *
 * 前三档与 `@topos/core/health` 的 `HealthState` **同名同义**，第四档
 * （`unavailable`）是本能力块专有的——core 不认识"定时任务"这个词，也不该认识，
 * 所以翻档这一层住在这里而不是那里。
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
 * ## 这一档的语义是「**本进程还答不上来**」，不是「本机没在跑」
 *
 * 触发条件是 `resolveSchedulerStatus` 里 `probe === undefined`。
 *
 * **这一档归谁，本轮翻过一次，注释一度没跟上：** 从前它只属于命令行（那个组合根没装
 * 探针），于是措辞可以指着一条命令行命令说"去敲 `topos daemon status`"。命令行装上
 * 真探针之后（`automation-scheduler.ts`，它产不出 `unavailable`），**剩下会走到这里
 * 的反而是桌面宿主**——它的探针要到 `main.ts` 起后台服务那一刻才装上，而界面在那之前
 * 就已经被告知可以连了。那段窗口很窄，却恰好落在"用户刚打开应用、第一眼看这一页"上。
 *
 * ## 于是末段不指任何一条命令
 *
 * 按 `rules/user-facing-copy.md`，"接下来做什么"指向的必须是**此刻真的执行得了**的
 * 动作。而这一档如今两种宿主都够得着：桌面端没有任何位置能执行 `topos daemon status`，
 * 命令行里也没有一个"应用"可以打开。**任何一条具体指令在另一半用户那里都是死路。**
 *
 * 所以这里只说清处境，把"去哪儿看"留给认识自己界面的那一层——与 `dispatch.ts` 的
 * `PREAPPROVAL_REMEDY` 是同一条裁决（那边也是 core 只说前两段、宿主补第三段）。
 */
const SCHEDULER_ABSENT: AutomationSchedulerStatus = {
  state: 'unavailable',
  detail: '本进程不执行定时任务，它们由本机的后台服务执行；当前无法确认它是否正在运行。',
};

/**
 * 探针答不上来时的那一档。三段式：发生了什么 / 为什么 / 下一步。
 *
 * **这一句只有这一份。** 从前宿主另抄了一份，前半句逐字相同、后半句已经分叉（这边写
 * 「请重启应用」，那边写「请退出并重新打开应用」）——同一件事在屏幕上有两种说法，
 * 用户读到哪一种取决于是哪一层先答不上来，没有任何一处说得出为什么。如今探针工厂也
 * 已迁回本插件，内外两层保险都复用下面这个常量对象。
 *
 * ## 后两段不指名任何一种宿主
 *
 * 它从前写的是「请退出并重新打开应用后重试；若状态仍无法获取，请在「设置 → 诊断」中
 * 查看运行环境检查结果。」——一条**桌面界面上的导航路径**加上一个只有桌面端才有的
 * 动作。而**命令行那一侧也装了探针**（`topos-cli` 的 `automation-scheduler.ts`），
 * 于是这句话会念给一个既没有应用可以重开、也没有那个屏幕可以打开的人听。
 *
 * 同一条规矩 `SCHEDULER_ABSENT` 上一轮已经改过（`781ad8b`），这里当时没跟上；
 * `health.ts` 那八句是第三轮。现在三处同一个口径：**这一层只说事实与"要发生什么它
 * 才会好"，指路留给认识自己界面的那一层。**
 *
 * ## 后两段与 `health.ts` 的 `unreadable` 那一档**逐字相同**
 *
 * 「探针答不上来」与「读不回来运行状态」是同一件事在两层上现形——上面那段注释说的
 * 正是它被抄成两份之后的下场。今天它仍然是两份字节（`health.ts` 的那两个常量没有
 * 导出，导出之后本文件引它不会成环：那边对本文件的引用是 `import type`），**由
 * `wiring.test.ts` 一条用例钉住"第一句之后一个字都不差"**，改一边另一边当场红。
 */
export const SCHEDULER_SILENT: AutomationSchedulerStatus = {
  state: 'unhealthy',
  detail:
    '无法获取后台服务的运行状态，因此定时任务是否会按时执行当前无法确认。' +
    '该服务重新启动后，定时任务才会继续执行。' +
    '若反复出现，请查看本产品的运行环境检查结果。',
};

/**
 * 探针炸了时那条**原始错误**的出口。
 *
 * ## 为什么非要有这一格
 *
 * `SCHEDULER_SILENT` 的第三段把用户送去「设置 → 诊断」。在这一格存在之前，探针抛出来
 * 的那条错被这里的 `catch` 整个丢掉，**一个字都不落盘**——于是那句指引指向一个什么都
 * 不会显示的页面：用户照做了，看到的是"未发现问题"，而定时任务确实没在跑。**指错地方
 * 比不指更糟**，它把用户唯一的下一步也消耗掉了。
 *
 * ## 形状照 `loop.ts` 的 `ScheduleLoopOptions.onError`
 *
 * **不抛给调用方**（那边的完整理由在 `loop.ts` 上）：这个函数的调用点是
 * `automation_list` 这类工具与 `automation.list` 这条 RPC，把探针的毛病翻成一次工具
 * 失败，等于让"后台服务答不上来"变成"这块能力用不了"——而 `SCHEDULER_SILENT` 那一档
 * 的全部意义正是**照常答，但如实说不确定**。
 *
 * ## 不接是什么后果
 *
 * 与 `preview.seam` 那条样板同形：**没有提供方是正常形态**——一个手里没有日志的调用方
 * （用例、一次性脚本）接不上也不该被迫接。但**这里的"不接"是有代价的**，与预览那一格
 * 不同：那边不接只是少一张缩略图，这边不接就是那条错重新消失。**两个组合根都该接上**
 * （桌面宿主接 `daemon.log`，命令行接它的诊断输出）。
 */
export type AutomationProbeErrorSink = (error: unknown) => void;

/**
 * 把探针（或它的缺席）翻成一档状态。**任何岔子都不会翻成 `running`。**
 *
 * `onError` 见 {@link AutomationProbeErrorSink}：探针抛出来的那条原始错误从这里出去，
 * **返回值一个字都不变**（插件自己的探针工厂也复用同一个常量对象）。
 */
export async function resolveSchedulerStatus(
  probe: AutomationSchedulerProbe | undefined,
  onError?: AutomationProbeErrorSink | undefined,
): Promise<AutomationSchedulerStatus> {
  if (probe === undefined) {
    return SCHEDULER_ABSENT;
  }
  try {
    return await probe();
  } catch (error: unknown) {
    onError?.(error);
    return SCHEDULER_SILENT;
  }
}

/**
 * 把宿主无关的健康判据接成 Automation 自己的调度状态探针。
 *
 * 这里拥有四档翻译与异常降级；组合根只负责提供健康读方，不再定义插件领域工厂。
 */
export interface AutomationSchedulerProbeOptions {
  readonly readProcessHealth: () => HealthVerdict;
  readonly readSchedulerProgress: () => SchedulerProgressReading;
  readonly now: () => number;
}

export function automationSchedulerProbeFrom(
  options: AutomationSchedulerProbeOptions,
): AutomationSchedulerProbe {
  return () => {
    try {
      return automationSchedulerStatusOf(
        automationHealthVerdictOf(
          options.readProcessHealth(),
          options.readSchedulerProgress(),
          options.now(),
        ),
      );
    } catch {
      return SCHEDULER_SILENT;
    }
  };
}

// ---------------------------------------------------------------------------
// 「应用最后一次运行到什么时候」
// ---------------------------------------------------------------------------

/**
 * 空白区间的起点：**应用最后一次运行到的那个时刻**。
 *
 * 它是 `../missed.ts` 推导"错过了几次"的唯一输入，来源是心跳记录的 `beatEpochMs`
 * （`@topos/core/health`）——那份文件是后台服务写的，它一死文件就停在最后一拍上。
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
     * 什么时候」都没有答案。**这两件事的区别归健康判定管**（它必须分开，因为一个说
     * "没在跑"、一个说"不知道"，下一步不一样）；本函数的下游只有一个分支——有起点
     * 就推导，没有就那一格缺席。
     *
     * **"文件不在"现在是罕见形态，不是常态。** 从前正常收场会把它删掉，于是每关一次
     * 应用都会走到这里；现在收场留下一份 `lifecycle: 'closed'` 的终局记录，走到这里
     * 的只剩"第一次运行"与"数据根被清过"。
     */
    return undefined;
  }
  const record = parseHeartbeat(text);
  return record === undefined ? undefined : { lastAliveEpochMs: record.beatEpochMs };
}

/**
 * **Node 这一侧唯一读系统时区的地方**（理由见文件头第一节）。
 *
 * **不是"全仓唯一"**——那句话被写了两轮，两轮都是假的。界面还有第二份
 * （`topos-app/src/automation-time.ts` 的 `localTimeZone()`），而且它是**刻意的**：
 * 那个包跑在 webview 里，引不动本包的 `/node` 入口。`use-automation.ts` 明写着两边
 * 「同一个读数、同一个 UTC 兜底」——所以真正要守的不是"只有一处读"，是**两处的兜底
 * 必须一致**：一边退 UTC、另一边退别的，同一台机器上同一条任务会被算到两个时刻，
 * 而没有任何一处会说。
 */
export function automationTimeZone(): string {
  const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return typeof resolved === 'string' && resolved !== '' ? resolved : 'UTC';
}

/**
 * 一个「数据根 + 用户」一份 store。
 *
 * ## 缓存不是为了省那点开销
 *
 * 是为了让 `claimRun` 的进程内串行队列**只有一条**：每次调用现造一个的话，两次并发
 * 认领会各自排在自己的空队列后面，而那条队列正是"同一个窗口只认领得到一次"今天唯一
 * 的依据（`store.ts` 文件头第二条）。调度主循环与模型手里那几件工具因此必须拿到
 * **同一个实例**，用例钉的是引用相等（`toBe`）。
 *
 * ## 键为什么是两样东西
 *
 * 从前它是 `WeakMap<ToposHost, AutomationStore>`。搬到这里之后键不能再是宿主——
 * 插件包够不着那个类型，而命令行那个组合根压根没有 `ToposHost`；工具那一侧手里
 * 有的是 `run.session.workspace`，它上面挂着 `process` 与 `userId` 两样
 * （`composition/workspace.ts`）。
 *
 * `ProcessContext` 自己**没有** `userId`，所以键必须是两者的组合：外层
 * `WeakMap` 挂在数据根上（进程上下文被回收时整张表跟着走），内层 `Map` 按用户分。
 * 反过来（`Map` 在外）会让一个 `ProcessContext` 在 dispose 之后仍被强引用住。
 *
 * ## 这张表为什么不寄存在模块上
 *
 * **模块级的一份 `WeakMap` 保证不了"一张表"，它保证的是"每份模块副本一张表"。**
 * 本包在仓里就有两份字节（工作区里的 `src`/`dist`，与
 * `topos-desktop/src-tauri/sidecar/node_modules/@topos/plugin-automation/dist/` 那份
 * 内嵌副本），任何一次让两份同时被加载进同一个进程的解析——嵌套 `node_modules`、
 * 一个打包过一个没打包——都会得到两张表。而那时的现象是**没有现象**：调度主循环拿
 * 甲表那个 store，模型手里的工具拿乙表那个，两条串行队列各排各的，
 * 同一个触发窗口被认领两次、任务执行两遍，沿途一处都不报错。这与
 * `loop.ts` 文件头第七条描述的那个坏形态是同一个，只是入口换成了模块解析。
 *
 * 于是表寄存在**进程唯一的那个位置**（`globalThis` 上一个 `Symbol.for` 的槽）而不是
 * 模块闭包里。键上带着版本号：**契约变了就不共享**——两个版本的 store 互相顶替比各排
 * 一条队更糟，那时退回"每份副本一张表"反而是对的。
 *
 * （交接单上另外两条备选各要改一个不在本包的地方：挂到 `ProcessContext` 上要动 core
 * 的 `composition/process.ts`，给 store 加品牌要动 `tools/index.ts` 的入参类型。
 * 这一条两处都不用碰。）
 */
type AutomationStoreTable = WeakMap<ProcessContext, Map<string, AutomationStore>>;

const STORES_KEY: unique symbol = Symbol.for('topos.plugin-automation.stores.v1');

/**
 * 那一格的类型是 `unknown`，**这不是偷懒**。
 *
 * `Symbol.for` 的名字是一个全进程共享的字符串键，谁都写得进去；把它声明成
 * `AutomationStoreTable` 等于在类型上假装"里面躺着的一定是本表"，而那正是
 * {@link storeTable} 要校验的那件事——声明成本表的话，那句校验在 TypeScript 眼里
 * 是一段永远为假的死代码。
 */
interface AutomationStoreRegistry {
  [STORES_KEY]?: unknown;
}

/**
 * 降级那一行痕往哪去。
 *
 * **缺省写 `process.stderr`，而不是一句空函数。** 本包别处的非致命故障一律走注入的
 * 出口（`AutomationProbeErrorSink`、`ScheduleLoopOptions.onError`），而那些出口都有
 * 一个真实的调用点会去接；这一格没有——两个组合根调 `automationStoreFor` 时都只递
 * 两个参数，而且它们没有理由为一个"正常情况下不存在"的岔路去接一条线。缺省若是空
 * 函数，下面那段降级在真实进程里就是静默的，与根本没写没有区别。
 *
 * 桌面宿主那一路 stderr 会被 `captureStderr` 收进轮转日志，命令行那一路直接落在终端上。
 * 注入只为用例——不许让用例去劫持进程真正的 stderr。
 */
export type AutomationStoreReport = (line: string) => void;

const REPORT_TO_STDERR: AutomationStoreReport = (line) => void process.stderr.write(line);

/** 占着那一格的是什么。**只报类型，不报内容**：那是别人的东西，倒进日志里不合适。 */
function occupantOf(value: unknown): string {
  return typeof value === 'object' && value !== null
    ? `一个 ${(value as { constructor?: { name?: string } }).constructor?.name ?? '无原型的'} 对象`
    : `一个 ${typeof value}`;
}

/** 降级之后本副本自己的那张表。**建一次**，见 {@link unsharedTable}。 */
let ownTable: AutomationStoreTable | undefined;

/**
 * 那一格被别人占着时交出去的表。**建一次，说一次。**
 *
 * 每次现建一张会把事情弄得更糟：那样连本副本内部都不共享，`claimRun` 的串行队列
 * 每次调用都是新的一条，"同一个窗口只认领得到一次"当场彻底失效。退回"每份副本各一
 * 张表"是这一档能守住的最好结果，而那句"只说一次"是因为这个函数在每一轮装配、
 * 调度循环每一拍上都会被调——一次一条的话，轮转日志几天就被同一句话挤满。
 */
function unsharedTable(occupant: unknown, report: AutomationStoreReport): AutomationStoreTable {
  if (ownTable === undefined) {
    ownTable = new WeakMap();
    report(
      '[topos-plugin-automation] 进程内共享定时任务缓存的那一格被别的东西占着' +
        `（${occupantOf(occupant)}），本进程退回「每份副本各用一张缓存表」。` +
        '后果是同一个触发时刻有可能被认领两次、同一条任务因此执行两遍。' +
        '这一格只由定时任务这一块写入，出现别的内容通常意味着本进程同时加载了两份' +
        '版本不同的定时任务代码，请让这台机器上的两份版本对齐后重试。\n',
    );
  }
  return ownTable;
}

/**
 * 这个**进程**里的那一张表，没有就现建一张。
 *
 * `globalThis` 的类型上没有、也不该有这个槽：它是本包私有的一格，键是一个别处拼不
 * 出来的 `Symbol.for` 名字。但"别处拼不出来"不等于"别处写不进去"——`Symbol.for` 的
 * 名字是全进程共享的字符串键。**拿到就 `as`** 的后果是：任何一个往同名槽里塞了别的
 * 形状的东西（另一个版本的本包、一次调试留下的手写值），都会让下一句
 * `stores.get(process)` 以一条**读不懂的 TypeError** 炸在装配期——那一刻用户什么都
 * 还没做，整块能力（在桌面端是整个进程）起不来。
 *
 * 于是校验一句，把这一档降级成"不共享"。**校验只到 `WeakMap` 这一层为止**：键上带着
 * 版本号，同名槽里的 `WeakMap` 按契约就是本表，而泛型参数在运行期不存在，谁也验不了。
 */
function storeTable(report: AutomationStoreReport): AutomationStoreTable {
  const registry = globalThis as unknown as AutomationStoreRegistry;
  const existing = registry[STORES_KEY];
  if (existing instanceof WeakMap) {
    return existing as AutomationStoreTable;
  }
  if (existing !== undefined) {
    // **不去顶掉它**：两个版本轮流把对方的表踢出去，比各排一条队还糟，且谁也不知道。
    return unsharedTable(existing, report);
  }
  const created: AutomationStoreTable = new WeakMap();
  registry[STORES_KEY] = created;
  return created;
}

export function automationStoreFor(
  process: ProcessContext,
  userId: string,
  report: AutomationStoreReport = REPORT_TO_STDERR,
): AutomationStore {
  const stores = storeTable(report);
  const perUser = stores.get(process) ?? new Map<string, AutomationStore>();
  stores.set(process, perUser);
  const cached = perUser.get(userId);
  if (cached !== undefined) {
    return cached;
  }
  const store = createAutomationStore({
    docs: process.docs,
    runs: process.storage.createEventStore<AutomationRunRecord>(
      path.join(process.home, ...automationRunsDirSegments(userId)),
    ),
    userId,
    now: Date.now,
    defaultTimeZone: automationTimeZone(),
    mutations: createFileAutomationMutationCoordinator(process.home),
  });
  perUser.set(userId, store);
  return store;
}
