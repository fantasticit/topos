/**
 * 自动化任务的存储契约：**两个面、两种寿命**。
 *
 * 1. **任务定义**是「可变的具名小文档」，落**用户级 `DocStore`**
 *    （`users/<uid>/automation/tasks/<id>.json`）。选 `DocStore` 的理由与记忆那边
 *    一字不差：用户要能**直接看、直接改、直接删**，而只追加的流做不到"删掉一条"
 *    ——它只能写墓碑，于是用户手工删掉原始那份之后盘上留一条指向虚空的墓碑，
 *    "手工编辑"与"在界面上删除"两条路径当场不等价。
 *
 * 2. **运行记录**是审计，落 `EventStore`，只追加，并**兼作幂等键的落点**。
 *
 * ## 四条形状上的决定
 *
 * - **一个任务一份文档，不是一份 `tasks.json` 装全部。** `DocStore.write` 是
 *   **后写胜**（`store/types.ts` 明写，没有 CAS），而 `atomic-write.ts` 保证的只是
 *   "不会读到半截"，**不是**"只有一个写者能赢"。全部装在一份文档里，两次并发写入
 *   （用户在界面上改任务甲、调度那侧停用任务乙）后写的那次会把先写的整份顶掉，
 *   丢的是**没被改的那一条**——最难查的那种丢法。一份一个的话，同一次事故最多丢
 *   一个任务，且丢的就是正在被写的那一个。
 *
 * - **标识不写进正文，文件名就是标识。** 两处都写等于同一个事实有两个真相来源，
 *   而两个真相来源必然带来一个没有好答案的冲突形态（文件叫 `a.json`、正文里写
 *   `"taskId": "b"`，该信谁）。不写，则用户把一份任务另存成别的文件名就直接是另一条任务。
 *
 * - **形状扁平到"只剩变体本身"**：除触发形态（它本来就是三选一的变体，且两个变体
 *   各带一个两字段的小对象）与生效区间那一对日期之外，全是标量。这份文件的写者
 *   包括人，嵌套三层的东西没人愿意用编辑器改。
 *
 * - **缺省一律 fail-closed**：缺 `enabled` 视为未启用、缺 `approvedMode` 取最窄的一档。
 *   反过来（缺省启用、缺省放宽）意味着一份没写完的文档会自己在无人值守时跑起来。
 *
 *   **这条规矩有两个例外，它们的共同点是"补的那一格不决定跑不跑、也不决定跑什么"**：
 *   宽限窗（`DEFAULT_AUTOMATION_GRACE_SECONDS`，取最窄等于永远不跑）与间隔触发的相位
 *   锚点（`task-doc.ts` 的 `INTERVAL_ANCHOR_ORIGIN`，那一格是一个人拿编辑器写不出来的
 *   数，而它决定的只是相位）。时区那一格形式上也由组合根补，但它是**必填**的：补的是
 *   本机时区并在下一次写入时落回盘上，含糊只有一次机会存在。
 *
 * ## 触发形态：与 `./schedule.ts` 同一份类型，不是两份
 *
 * 本文件**不再自己声明触发形态**，`AutomationTrigger` 就是 `ScheduleTrigger` 的别名，
 * `AutomationTask` 直接 `extends ScheduledTask`。于是 `AutomationStore.readTask()` 读回来的
 * 东西**不经任何转换**就是 `evaluateSchedule()` 的第一个入参——两层对不对得上由编译器答，
 * 不由一个手写的 `as` 函数答（那种函数出错时是静默的：字段名打错只会得到 `undefined`）。
 *
 * 曾经的落盘形态是 cron 表达式 + `everySeconds` + ISO 时刻，**已废弃**，两条理由：
 *
 * 1. **cron 表达式是一整个解析问题**（五栏、步进、范围、列表、`L`/`W`/`#`，以及各家
 *    实现互不兼容的那些扩展），而 `schedule.ts` 整个避开了它——用户在界面上选的本来就是
 *    "每天 09:00 / 每周一 / 每月 1 号"，编码成 cron 再解析回来是绕一圈，还凭空引进一个
 *    方言问题：同一个字符串在两个库里是两个含义，而那种分歧不会报错。
 * 2. `schedule.ts` 已经把**夏令时**（回拨取第一次、前拨顺移）与**相位锚点**
 *    （`anchorEpochMs` 刻意不经过本地时钟）想清楚了，而这两种语义在 cron 字符串里
 *    **表达不出来**——把它当落盘形态等于把已经解决的问题重新变成未解决的。
 *
 * 代价是诚实的：`anchorEpochMs` / `atEpochMs` 落盘时是 epoch 毫秒，人在编辑器里读不出
 * 那是哪一天。这是**故意的**——那两个字段的语义就是"绝对时间线上的一个点"，写成本地时刻
 * 就得在每次读取时重新解释一遍，而重新解释会把夏令时的歧义引进两个本来没有歧义的形态。
 * 界面负责把它显示成人话；文件负责说得准。
 *
 * ## 时区与宽限窗**必须落盘**
 *
 * `schedule.ts` 把 `timeZone` 当 `evaluate()` 的入参、把 `graceSeconds` 当任务字段，但它
 * **不管落盘**。这两样不进文档的后果是同一个：用户设的值在进程重启后就没了，任务在错误的
 * 时刻跑（时区退回本机 / 宽限窗退回缺省），而**沿途没有任何一处会报错**——界面、日志、
 * 文件三处都看不出哪里不对。所以它们是 `AutomationTask` 上的必填字段。
 *
 * ## 落点与保护名单
 *
 * 两个面都落在 `<home>/users/<uid>/automation/` 之下，因此**继承 `runtime-access.ts`
 * 的 `CRITICAL_DIRS` 里 `users/` 那一条**（design §3.4 给的两条路里的后一条：
 * "明确论证 `users/` 的继承"）。
 *
 * **不要再为它加一条嵌套的 `CRITICAL_DIRS` 条目**：那份判定是
 * `CRITICAL_DIRS.find(([name]) => startsWithSegments(name, segments))`，`users` 先命中，
 * 嵌套那条永远轮不到——加进去的是一条不会执行的死规则，外加一句永远不会被读到的理由。
 * 要让这条继承不被无声改掉，靠的是本目录用例里那条"落点在 `users/<uid>/` 之下"的断言。
 */
import type { DocKey } from '@topos/core';
import type { SummonRef } from '@topos/core/protocol';

import type { EffectiveRange, ScheduleTrigger, ScheduledTask } from './schedule.js';

export type { SummonRef } from '@topos/core/protocol';

/**
 * 用户目录那一段。**与 `createAgentHomeLayout` 里的 `usersDir` 是同一个字面量**
 * （core 没有把它导出成常量）；用例断言两者指向同一棵子树，漂了会红。
 */
const USERS_DIRNAME = 'users';
const AUTOMATION_DIRNAME = 'automation';
const TASKS_DIRNAME = 'tasks';
const RUNS_DIRNAME = 'runs';

/** 任务文档的后缀。目录里其余文件（笔记、编辑器备份）**不是坏记录，是不是任务**。 */
export const AUTOMATION_TASK_SUFFIX = '.json';

/**
 * 标识的合法形态。
 *
 * 比 `EventStore` 的流 id（`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`）更严一档，是刻意的：
 * 同一个标识既要当文件名（`DocStore` 的键段）又要当流 id，取两边的交集才不会出现
 * "任务建得出来、运行记录写不进去"这种一半可用的状态。
 */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function isSafeAutomationId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID.test(value);
}

/**
 * 本插件的 id。**一处写，两处用**：提示词节的来源标记
 * （`automationPromptDir()` 的 `origin.plugin`）与桌面宿主能力块表上那一格
 * （清单 `capability.key`）说的是同一个东西。
 *
 * 抄字面量的后果分别是：来源标记抄错，那一节的排序区间从插件的 [50, 89] 松成核心的
 * [0, 99]，且**没有任何一处报错**；能力块 id 抄错，界面上那一格拨的是另一块能力。
 */
export const AUTOMATION_PLUGIN_ID = 'automation';

/** 任务文档目录相对数据根的各段。组合根用它拼绝对路径。 */
export function automationTaskDirSegments(userId: string): readonly string[] {
  return [USERS_DIRNAME, userId, AUTOMATION_DIRNAME, TASKS_DIRNAME];
}

/** 运行记录（`EventStore` 的根）相对数据根的各段。 */
export function automationRunsDirSegments(userId: string): readonly string[] {
  return [USERS_DIRNAME, userId, AUTOMATION_DIRNAME, RUNS_DIRNAME];
}

/** 任务文档的命名空间前缀（`DocStore.list` 的入参）。 */
export function automationTasksPrefix(userId: string): DocKey {
  return automationTaskDirSegments(userId).join('/');
}

/** 一条任务的文档键。 */
export function automationTaskKey(userId: string, taskId: string): DocKey {
  return `${automationTasksPrefix(userId)}/${taskId}${AUTOMATION_TASK_SUFFIX}`;
}

/**
 * 触发形态。**与调度层是同一个类型**，不是"落盘用的那一份"。
 *
 * 别名而不是重新声明一遍结构：重新声明的两份会各自演化，而它们漂开时
 * TypeScript 只在真正把一份喂给另一份时才说话——本模块从不那么做（它只落盘），
 * 于是漂移会一直安静到运行期。
 */
export type AutomationTrigger = ScheduleTrigger;

/** 生效区间。两端都是本地日 `YYYY-MM-DD`、闭区间；`null` 表示那一端不设限。 */
export type AutomationEffectiveRange = EffectiveRange;

/**
 * 触发形态那个**闭集的运行期形态**：`ScheduleTrigger` 是类型，运行期什么都不剩，而
 * 校验（`task-doc.ts` 的 `readOneOf`）、工具入参（`tools/input.ts`）与界面上那三个选项
 * 都要一份**枚举得出来的名单**。两份东西说的是同一件事，因此两个方向都要焊住。
 *
 * ## 焊住的是两个方向，缺一个都会漏
 *
 * 1. **表 → 联合**（下面那句 `satisfies`）：这张表里多出一档、或某一档拼错，编译不过。
 * 2. **联合 → 表**（`AutomationTriggerKindsAreExhaustive`）：往 `ScheduleTrigger` 加第四
 *    个变体而这张表没跟上，编译不过。
 *
 * 从前只有第一个方向——严格地说是一个都没有：那时这里只是一句裸的 `as const`。
 *
 * ## 只焊一个方向会怎样：加一个 `CronTrigger` 试试
 *
 * 往 `ScheduleTrigger` 加上 `{ kind: 'cron'; … }` 而这张表停在三档：**编译器确实会红，
 * 但一条都不是在说闭集少了一档**。实测（**把下面那条反向焊接一并注释掉之后**，在本包
 * 跑 `tsc --noEmit`）是 8 条，全部来自
 * 拿到具体变体之后的收窄——`describeTrigger` 排掉 `once` / `interval` 之后无条件读
 * `trigger.at` 与 `trigger.cadence`（`node/tools/receipt.ts`，命令行侧的
 * `automation-format.ts` 同形），`schedule.ts` 的窗口算术同理。它们说的是"你忘了处理
 * 这一档的日期算术"，一个尽责的实现者补完那 8 处就再没有任何提示了——
 * **而这张表仍然停在三档**。
 *
 * 到那一刻才是真正的失效面，且三处各自都"正常工作"：`task-doc.ts` 的 `readOneOf`
 * 当场拒（"「触发方式」只能是 calendar / interval / once 之一"），模型于是**写不出
 * 这个形态**；schema 里 `trigger` 那一格的三个变体里也没有它；界面那三个选项同理。
 * 新加的这一档就这样安静地不存在，没有任何一处说得出为什么。
 */
export const AUTOMATION_TRIGGER_KINDS = [
  'calendar',
  'interval',
  'once',
] as const satisfies readonly ScheduleTrigger['kind'][];

/** 这张表里的一档。 */
export type AutomationTriggerKind = (typeof AUTOMATION_TRIGGER_KINDS)[number];

/** `T` 必须是空集。**非空时这一句编译不过**，报在实参那一行上。 */
type Empty<T extends never> = T;

/**
 * 反向那一焊：**联合里的每一档都必须在上面那张表里**。
 *
 * 导出是为了让它"被用到"（`noUnusedLocals` 与 `@typescript-eslint/no-unused-vars` 都会
 * 掐掉一个没人引的本地类型别名，而这里要的恰恰是一个没有运行期形态、也不打算有消费者
 * 的东西）。它**不进 `index.ts` 的导出清单**，因此不构成本包的公开 API。
 */
export type AutomationTriggerKindsAreExhaustive = Empty<
  Exclude<ScheduleTrigger['kind'], AutomationTriggerKind>
>;

/** 周期触发的三档。**闭集**：不在其中的一律拒，不猜、不退回 `daily`。 */
export const AUTOMATION_CALENDAR_UNITS = ['daily', 'weekly', 'monthly'] as const;

/**
 * 间隔触发的两档。
 *
 * **只有分钟与小时，没有"秒"也没有"天"**：秒级间隔在一个按墙钟重判的调度器上没有意义
 * （tick 周期就比它长），而"每 N 天"的用户意思几乎总是"每天某个时刻"，那是 `calendar`
 * ——用 `interval` 表达会得到一个随夏令时漂移的时刻，而那正是 `anchorEpochMs` 的语义。
 */
export const AUTOMATION_INTERVAL_UNITS = ['minutes', 'hours'] as const;

/**
 * 宽限窗的缺省值：**300 秒（5 分钟）**。
 *
 * 这是本文件里唯一一个**不取最窄**的缺省，因为最窄在这里等于"永远不跑"：
 * `graceSeconds` 为 0 意味着"到点"退化成「墙钟与窗口起点毫秒相等」，而调度是按 tick 醒的，
 * 那个相等永远不会发生。fail-closed 的本意是"没写完的东西不要自己跑起来"，不是
 * "写完了也不跑"——后者不是安全，是静默失效，而静默失效是无人值守最坏的那种。
 *
 * 上界取 300 而不是更大，是因为它等于界面上最短的那一档周期（每 5 分钟）：宽限窗不超过
 * 一个周期，就保证了醒来时最多把**紧邻的上一个**窗口判为到点，更早的一律走"跳过、不补跑、
 * 留痕"。取得更大则一次长时间休眠之后会有一个明显过期的窗口被当成"刚到点"跑起来。
 */
export const DEFAULT_AUTOMATION_GRACE_SECONDS = 300;

/**
 * 宽限窗的上界，**与 `schedule.ts` 的 `assertValidTask` 是同一个数**（一天）。
 *
 * 两处必须一致，否则会出现"存得进去、跑起来抛错"的任务——那种任务在界面上是一条
 * 保存成功、然后每个 tick 都失败的记录，而失败发生在离用户最远的那一层。
 */
export const MAX_AUTOMATION_GRACE_SECONDS = 24 * 60 * 60;

/**
 * 预先批准的档位。
 *
 * **`danger-full-access` 不在其中，而且不是漏了。** 那一档不经沙箱接缝
 * （`exec/sandbox.ts` 的 `isUnrestricted` 下调用方走显式分支直接启动原命令行），
 * 沿途一个断言都不会响；而自动化运行在无人值守时没人能当场点头。
 * 它只能是**此刻这个人**为**这一次提交**做的决定，因此在任务文档解析层就拒掉。
 */
export const AUTOMATION_APPROVED_MODES = ['read-only', 'workspace-write'] as const;
export type AutomationApprovedMode = (typeof AUTOMATION_APPROVED_MODES)[number];

/**
 * 一条任务定义。`taskId` 来自文件名，不在正文里。
 *
 * **`extends ScheduledTask`** 是本模块与调度层之间那条接缝的全部实现：它把
 * `taskId` / `trigger` / `effectiveRange` / `graceSeconds` 一并继承下来，于是
 * `evaluateSchedule(await store.readTask(id), …)` 直接编译得过。调度层日后往
 * `ScheduledTask` 上加字段，本文件会**当场编译不过**（解析函数没供上那个字段），
 * 而这正是我们要的——比一个悄悄少填一格的转换函数好。
 */
export interface AutomationTask extends ScheduledTask {
  /** 宿主解释的不透明结果投递目标；调度器不读取凭据。 */
  readonly deliveryTarget?: string | undefined;
  readonly name: string;
  readonly enabled: boolean;
  /** 可选的工作区指向。**不给即不绑定工作区**，由调用方决定这时候怎么办。 */
  readonly workspaceId?: string | undefined;
  readonly prompt: string;
  /**
   * 点名的模型档案。**可选，缺省语义是"用这次装配的默认模型"**——与
   * `RunSubmit.modelProfileId`（`host.ts`）同一个字段、同一句缺省注释。它与
   * `timeZone` 不同不必 fail-closed：没写时区会让触发时刻本身产生歧义，没写模型
   * 只是退回一个本来就存在、本来就跑得通的默认档案，不构成"没写完就别自己跑"。
   */
  readonly modelProfileId?: string | undefined;
  /**
   * 召唤的专家或团队。**可选，缺省语义是"不召唤，用默认 agent"**。
   *
   * 类型是 `@topos/core/protocol` 的 `SummonRef`，不是照抄一份同形状的新类型：
   * 会话内召唤、界面上的召唤目录与这里"谁能被召唤"必须永远是同一个答案，多份声明
   * 迟早会漂开，而漂开的那一刻不会有任何编译错误提醒——除非它们本来就是同一个类型。
   *
   * **这条裁决此前只是句愿望**：声明住在宿主的 `session-team.ts`，界面引不动宿主，
   * 于是那边自己抄了一份，全仓一共三份。上移 core 之后三处共用同一个声明，它才第一次
   * 真正兑现。
   *
   * **中转站也已经拆掉了**：宿主与界面从前各有一个再导出站（`session-team.ts` /
   * `summon-catalog.ts`），那正是副本最容易复发的地方——守它的源码断言只盯着那两个
   * 文件，第四份副本落在同包别的文件里两条都不响。现在两个包的每一个消费点都直接引
   * `@topos/core/protocol`，而那两条断言改成了扫整棵 `src/`，外加一条「引这两个名字的
   * 来源去重后必须恰好是 `['@topos/core/protocol']`」——转出站一旦复活，它的消费点
   * 会当场把它点名。
   */
  readonly summon?: SummonRef | undefined;
  readonly approvedMode: AutomationApprovedMode;
  /**
   * 「允许读取网页」：无人值守的运行里，工具自报只读的网络取用能否按标准审批模式放行。
   * **缺省 `false`**，解析后总有值。只能由用户在编辑页开启（或手改自己的任务文件）；
   * 模型的工具改不了它，模型改写指令 / 工作区 / 召唤对象 / 模型档案 / 执行权限档位时自动关闭
   * （`topos-automation-network-read` design §2、§6.3）。
   */
  readonly networkRead: boolean;
  /**
   * IANA 时区名（如 `Asia/Shanghai`）。**必填且必须落盘**（理由见文件头）。
   *
   * 它是任务的字段而不是 `evaluate()` 的入参：一个人可以有跑在两个时区上的两条任务
   * （"北京时间九点的晨报"与"纽约时间九点的对账"），而入参那种形状只表达得了一个。
   * 文档里缺这一格时由 `AutomationStoreOptions.defaultTimeZone` 补上，并在下一次写入时
   * 落回盘上——含糊只有一次机会存在。
   */
  readonly timeZone: string;
}

/**
 * 运行记录的结局。
 *
 * `skipped` 不是失败：错过的窗口按规矩跳过不补跑（design §5），而"跳过了"这件事
 * 必须留痕，否则用户看到的是一条什么都没发生的任务。
 */
export const AUTOMATION_RUN_STATUSES = ['claimed', 'succeeded', 'failed', 'skipped'] as const;
export type AutomationRunStatus = (typeof AUTOMATION_RUN_STATUSES)[number];

/**
 * 一条运行记录。
 *
 * **`task` 是当时那一份的快照，不是指向任务定义的引用。** 改了任务定义，历史记录
 * 里记的仍是当时那一份——运行记录是审计，不是配置的镜子。用 id 现读现拼的话，
 * 一次改名就会把过去半年的记录全部改写，而没有任何一处会说。
 */
export interface AutomationRunRecord {
  readonly taskId: string;
  /**
   * 幂等键：调度那一侧算出的"这个任务、这个窗口"的稳定键（`idempotencyKeyOf`）。
   *
   * 它的语义是**这个窗口已经被处置过**，不是"成功过"——`skipped` 同样占位，
   * 否则"跳过不补跑"这条规矩下一个 tick 就失效了。
   */
  readonly windowKey: string;
  /** 记录写入时刻（epoch 毫秒），取自注入的钟。 */
  readonly at: number;
  readonly status: AutomationRunStatus;
  /** 给用户看的一句话（如"后台服务当时未运行，本次触发已跳过。"）。 */
  readonly detail?: string | undefined;
  readonly task: AutomationTask;
}

/** 追加一条运行记录要给的东西。时刻由 store 从注入的钟取，调用方给不了。 */
export interface AutomationRunInput {
  readonly task: AutomationTask;
  readonly windowKey: string;
  readonly status: AutomationRunStatus;
  readonly detail?: string | undefined;
}
