/**
 * 定时任务的**调度主循环**：按 tick 起搏，每一拍把所有启用的任务喂给 `evaluateSchedule`，
 * 到点的认领下来交出去执行，错过的留一条痕，然后报一次"这一轮跑完了"。
 *
 * 在这份文件之前，`evaluateSchedule()` 唯一的生产调用者是 `automation-rpc.ts`，而那里
 * 只取它的 `next` 给界面显示"下次运行时间"——**没有任何东西会真的执行这些任务**。
 * `markScheduled()` 同样全仓零生产调用者，于是 `HeartbeatRecord.lastScheduledEpochMs`
 * 永远是 `null`，`verdict.ts` 的基线退回启动时刻，后台服务起来
 * `3 × DAEMON_SCHEDULE_TICK_MS` 之后**必然、且永久**把自己报成 `schedule-stale`。
 * 那句提示叫用户退出重开，而重开改变不了任何事——它描述的是一次瞬时故障，
 * 真相是一整块功能没实现。这份文件是那一块。
 *
 * ## 五条形状上的决定
 *
 * ### 一、"一轮跑完"以**判完并交出去**为准，不是以运行结束为准
 *
 * `MISSED_TICKS_BEFORE_STALE` 的注释自己写着"调度一轮本来就可能被一次长运行占住"。
 * 那句话如果按字面实现——每拍等所有运行结束再报数——一次两小时的任务会让服务在
 * 90 秒后把自己判成卡死，而它明明正干着用户交代的事。
 *
 * 于是 `dispatch` **不被 await**（见 `runRound`）：一轮的职责到"把这次触发交出去"为止。
 * 这也正是"不许自己进 driver"那条账的形状——排队、并发上限、限流全归 `host.submit`
 * 那一侧，本模块一个都不重做。
 *
 * 反过来说，**判定本身卡住时这个循环必须停止报数**：读盘挂死、`claimRun` 永不返回，
 * 这几种下一拍进不来（见下面第二条的重入闸），`markScheduled()` 也就不再被调，
 * `schedule-stale` 如实亮起。那一档因此仍然是有区分力的——它只是不再对"任务跑得久"
 * 说谎。
 *
 * ### 二、上一拍没跑完，这一拍**整拍跳过**，且**不报数**
 *
 * 重叠地跑会让同一个窗口被两次判定同时看见，而幂等的那道闸（`claimRun`）是
 * 进程内串行的"先查后写"——两个并发调用者会各排各的队，谁也拦不住谁。
 * 跳过的那一拍不调 `onRoundComplete`：它确实没跑完一轮，报数就是一句假话。
 *
 * ### 三、零任务照样算"跑完一轮"
 *
 * 一个装了零条任务的后台服务是**健康**的，不是卡住的。"没有任务要跑"与"跑不动了"
 * 是两件事，把前者报成后者，等于让一个完全正常的服务每次打开都弹一句要人重启应用的
 * 提示——而重启改变不了任何事。这一条是用户报的那个现象最直接的一半。
 *
 * ### 四、单条任务出岔子不拖垮整轮，**包括它连读都读不回来的时候**
 *
 * 有两处会为一条任务抛错，此前只兜住了后一处：
 *
 *  1. **读盘那一处**——`store.ts` 的规矩是「坏记录显式报错，不静默跳过」，于是一份
 *     手改坏的文档会让整次枚举抛。这一处从前没兜：整轮当场作废 → `onRoundComplete`
 *     不调 → `markScheduled()` 不调 → 90 秒后 `schedule-stale`，而**每一拍都撞上同一份
 *     文档，永久如此**。盘上其余那些完全正常的任务一次都不会被交出去，而用户读到的是
 *     「请退出并重新打开应用」——重开一次不改变任何事。
 *  2. **判定那一处**——`evaluateSchedule` fail-closed。
 *
 * 现在两处一致：坏的那条**逐条留痕**，其余照跑。读盘那一半靠 `store.scanTasks()`
 * 把「读得回来的」与「读不回来的」分开交（`listTasks()` 那条整份失败的语义没有变，
 * 「定时任务」那一页要的正是它）。
 *
 * ### 四之二、有坏文档的那一轮**照样报数**
 *
 * 这条要写清楚，因为它看起来像在掩盖故障。三条理由：
 *
 *  - **调度确实推进了。** 其余任务全部判过、该触发的都交出去了。不报数的那句话是
 *    「调度已停止推进」，而它是假的。
 *  - **`schedule-stale` 那一档的指引对不上这个病因。** 它叫用户退出重开应用，而重开
 *    一次不会改变一份坏在盘上的 JSON。用一个永久亮着、且指错方向的告警去表达"有一份
 *    配置写坏了"，等于同时废掉这个告警和这条线索。
 *  - **坏文档是一条用户改得回来的配置错误，不是运行时故障。** 它自己那条错带着文件
 *    位置与"请修正该文件后重试"，本模块原样转给 `onError`（产线上落进
 *    `daemon.log`）；而用户打开「定时任务」那一页时，`listTasks()` 会把同一条错整份
 *    抛给他看——那才是这条痕真正被人读到的地方。
 *
 * **同一份坏文档不许每一拍刷一条**：30 秒一拍、一天 2880 条，五 MiB 的轮转日志九天
 * 就把别的线索挤没了——而那些线索正是这份日志存在的理由。于是按「文档 + 那条错的
 * 措辞」去重，只在它**第一次出现**、以及**变了之后**报一次（用户修了又改坏，报第二次）。
 *
 * ### 五、游标在内存里，一个进程一份
 *
 * `evaluateSchedule` 的 `missed` 是 `(游标, 现在]` 之间的窗口，因此**没有游标就没有
 * "错过"可言**——`automation-rpc.ts` 传的那个恒为 `null` 的游标算不出任何 missed，
 * 那对它是对的（它只要 `next`），对这里不是。
 *
 * 落盘的备选被否掉是因为它买不到东西：进程重启后游标为 `null`，`evaluateSchedule`
 * 自己的规矩是"没有历史就没有错过可言"，于是停机期间的窗口一条都不会被报成错过——
 * 而这恰好是我们要的（那些窗口本来也不补跑，`MAX_MISSED_WINDOWS` 还会把清单截断）。
 * 落盘只会让一次长停机在重启时刷出一屏"已跳过"，那是噪音不是信息。
 *
 * ### 六、「这一块能力开着吗」**每一拍问一次**，不是起循环那一刻问一次
 *
 * 停用的落点是一份**持久的**用户偏好（桌面宿主的 `capabilities/disabled.json`），
 * 而这个循环在后台服务启动时一次性起、此后一直转。起循环那一刻取一次的后果很具体：
 * 用户在界面上把「定时任务」关掉之后，**任务照跑，直到他重启后台服务为止**——而
 * 那一页上写着"已停用"。那正是 `host-capabilities.ts` 明文点名要避免的形态的镜像
 * （`design.md` §7.3）。
 *
 * 代价是每拍多一次读盘，量级与这一拍本来就要做的目录枚举差着一个数量级。
 *
 * 三条附带的决定，各自都有一个不这么做就会出现的坏形态：
 *
 *  - **关着的那一拍照常报数。** 不报数的话，`3 × tick` 之后服务把自己判成
 *    `schedule-stale`，而那一档的指引是"请退出并重新打开应用"——对不上病因（是用户
 *    自己关的），而且重开一次改变不了一条持久的偏好。与第三条同源：一个被关掉的
 *    能力块不是一个卡住的调度器。
 *  - **关着的时候把游标清掉。** 留着的话，关掉一周再打开，第一拍会把这一周里的窗口
 *    全判成"错过"并逐条留痕——一屏"已跳过"，正是第五条否掉落盘游标时说的那种噪音。
 *    清掉之后重新启用等同于一次重启："没有历史就没有错过可言"。
 *  - **问不出来（抛错）时按开着算**，并把那条错报出去。极性照
 *    `readDisabledCapabilities` 那条既有裁决——"读不出来即当作没关过"，那份偏好不是
 *    安全边界。反过来会让一次读盘失误安静地关掉一整块功能，而界面上仍写着"已启用"。
 *    **报出去的那条同样要去重**（{@link createSwitchReporter}）：这条路每 30 秒走一遍，
 *    不去重就是一天 2880 条，与上面第四之二条那个算术一字不差。
 *
 *    **今天桌面宿主走不到这一档，那不是这道闸多余。** 那个组合根递进来的闭包自己
 *    兜住了坏文档（`capability-state.ts` 退回"没关过"并留一行痕），去重也在它那一侧
 *    做——**每拍一次的路径由谁递闭包谁负责**，本模块看不见调用方拿什么去算这个布尔。
 *    这道闸守的是"`enabled` 真抛出来"那一档。**今天它没有任何现实产线路径**：桌面
 *    宿主那条闭包里，读盘全包在 try 里、集合运算是纯的，唯一抛得出来的是那句
 *    `stderr.write` 自己——而它真抛的时候，这里的 `report` 会往同一条死流上再写一次。
 *    闸仍然留着：`startScheduleLoop` 是导出的，模块边界上的不变量不该由某一个组合根
 *    此刻的实现决定；换一个组合根、或那条闭包哪天改成读第二份配置，它立刻就在路上。
 *    如实记在 `tasks.md` 的「已知口子」里。
 *
 * ### 七、**起循环要出示单实例锁**（`design.md` §6.1）
 *
 * "只有一个进程跑这个循环"从前是一句**约定**——写在装配表上的一行"起循环：host 仅此"。
 * 一个组合根少想一步就破，而本仓没有 CI 门禁，只有本地钩子拦得住。破了之后没有任何
 * 一处会报错：`claimRun` 的"同一个窗口只认领得到一次"靠的是**进程内**串行队列
 * （`store.ts` 文件头第二条），两个进程同时跑循环时同一个窗口被认领两次、任务跑两遍，
 * 沿途一处都不响。
 *
 * 于是约束的键换成「**只有持有单实例锁的那个进程才起循环**」，落成 {@link
 * ScheduleLoopOptions.lock} 这个必填参数：拿不出锁就起不了循环，破不了。
 */
import {
  evaluateSchedule,
  type ScheduleCursor,
  type ScheduleDecision,
  type ScheduleWindow,
} from '../schedule.js';
import type { AutomationRunInput, AutomationRunRecord, AutomationTask } from '../types.js';

import type { AutomationTaskFailure, AutomationTaskScan } from './store.js';

/**
 * 循环要用到的存储那两件事。**收窄到两个方法**，与 `AutomationStoreOptions.docs`
 * 同一条规矩：多出来的每一个方法都会变成将来换实现时的额外负担，也会让用例的假件
 * 不得不实现一堆它根本不碰的东西。
 */
export interface ScheduleLoopStore {
  /**
   * 逐条读一遍，**坏的那些单独交出来**。
   *
   * 收 `scanTasks` 而不是 `listTasks`，理由是文件头第四条：后者一份坏文档整份失败，
   * 而那会让盘上其余全部任务永久停摆。
   */
  scanTasks(): Promise<AutomationTaskScan>;
  claimRun(input: AutomationRunInput): Promise<AutomationRunRecord | null>;
  /**
   * 交付没成时**再追一条**。
   *
   * 走 `appendRun` 而不是 `claimRun`：那个窗口刚刚才被认领过，幂等那道闸会把这一条
   * 挡掉，于是盘上永远停在"已提交"——而它根本没提交出去。运行记录是只追加的审计，
   * 同一个窗口上先后两条（`claimed` 然后 `failed`）正是它该有的样子。
   */
  appendRun(input: AutomationRunInput): Promise<AutomationRunRecord>;
  /** 停用耗尽的任务要用的那一对。**先读后写**，理由见 `disableExhausted`。 */
  readTask(id: string): Promise<AutomationTask | null>;
  writeTask(task: AutomationTask): Promise<unknown>;
}

/**
 * 把一次到点的触发交出去执行。
 *
 * **返回的 promise 不会被 await**（文件头第一条）。实现方一般是
 * `host.submit(...)`——排队、并发上限、限流都归它，本模块不重做。
 */
export type ScheduleDispatch = (task: AutomationTask, window: ScheduleWindow) => Promise<unknown>;

/**
 * 起搏器接缝：按 `intervalMs` 反复调 `fn`，返回停表函数。
 *
 * 与 `HeartbeatTimerSeam` 同形同因——固定墙钟 sleep 在本仓不算等待，而这里全部的
 * 语义都在"第几拍发生了什么"上，与真实时间无关。缺省实现是 `setInterval` + `unref`：
 * 调度自己不该成为"进程为什么不退出"的理由。
 */
export type ScheduleTimerSeam = (fn: () => void, intervalMs: number) => () => void;

/**
 * **这个进程手里那把单实例锁。**
 *
 * ## 形状为什么只有这两格
 *
 * 锁的实现住在组合根那一侧（桌面宿主的 `single-instance.ts`：一个绑在回环上的端口，
 * 由内核记账）。本包引不动它，也不该引——依赖方向是宿主依赖插件。于是这里只声明
 * **出示得了什么**，让那边那份 `SingleInstanceHeld` 结构上正好对得上：
 *
 * - `ok: true`——**抢锁的结果是一个判别联合**，抢不到那一支的这一格是 `false`。
 *   写成字面量 `true` 而不是 `boolean`，是为了让"把抢不到的那个结果直接递进来"
 *   在编译期就不成立。
 * - `release()`——**本模块一次都不调它**。它在这里是**真伪的判据**：一个随手拼出来
 *   的 `{ ok: true }` 与一把真锁的差别就在于它还锁不还锁得掉，而这一格逼着调用方
 *   递的是那个真句柄本身，不是一句"我有锁"的声明。
 *
 * ## 它挡得住什么、挡不住什么
 *
 * 挡得住的是**装配漏想一步**：一个组合根想起循环，就必须先把锁拿到手里，而拿锁那
 * 一步本身是排他的。挡不住的是一个铁了心要绕过去的调用方（TypeScript 是结构类型，
 * 任何人都造得出一个形状对得上的赝品）——那不是这道闸的目标。它要挡的是**无意的
 * 破坏**，而那正是本仓唯一真正发生过的那种。
 */
export interface ScheduleLoopLock {
  /** 锁**真的在手里**。抢不到时那个结果的这一格是 `false`，因此递不进来。 */
  readonly ok: true;
  /** 还锁。**本模块不调用它**，理由见上面第二条。 */
  release(): Promise<void>;
}

export interface ScheduleLoopOptions {
  /**
   * **这个进程持有的单实例锁。必填。**（文件头第七条、`design.md` §6.1）
   *
   * 不是为了让循环去用它，是为了让**拿不出锁的进程起不了循环**。命令行那个组合根
   * 因此接不上这个循环：它不取锁，也就出示不了句柄——而那正是要挡的那件事。
   */
  readonly lock: ScheduleLoopLock;
  readonly store: ScheduleLoopStore;
  /** 墙钟。**注入**，本模块一个字节的当前时间都不自己取。 */
  readonly now: () => number;
  readonly dispatch: ScheduleDispatch;
  readonly tickIntervalMs: number;
  readonly schedule?: ScheduleTimerSeam | undefined;
  /**
   * 「定时任务」这一块能力**此刻**开着吗。**每一拍问一次**（文件头第六条）。
   *
   * 由组合根提供，因为答案住在宿主那一侧（桌面宿主是 `capabilities/disabled.json`
   * 加环境变量的那套优先级，本包够不着也不该够得着）。**不提供即恒开**——那是一个
   * 没有能力块概念的宿主的正常形态，不是缺失（`preview.seam` 那条样板）。
   *
   * **是一个函数而不是一个布尔**：布尔在起循环那一刻就取好了，此后无论用户怎么拨
   * 都不会再变——那正是这条接缝要修的东西。
   */
  readonly enabled?: (() => boolean | Promise<boolean>) | undefined;
  /**
   * **一轮成功跑完**。产线上接的是 `HeartbeatController.markScheduled`。
   *
   * 语义是"调度还推得进"，**与这一拍有没有任务到点无关**（文件头第三条）。
   */
  readonly onRoundComplete: () => void;
  /**
   * 出岔子的出口。**不抛给调用方**：调用方是一条定时器回调，抛出去就是一个无人处理的
   * 异常，而 Node 22 对它的反应是把整个进程干掉——为了记一次调度失败而杀死服务，
   * 恰好是这套东西存在的反面（与 `HeartbeatOptions.onError` 同一条理由）。
   */
  readonly onError?: ((error: unknown) => void) | undefined;
}

/**
 * 收场时等在飞的那些落地，最多等这么久。
 *
 * 一次交付的 `dispatch` 走到 `host.submit` 返回为止（"这次提交被受理了"），正常在
 * 几十毫秒内；五秒给的是"模型档案要解析、工作区要打开、会话锁要取"这一串都慢一点
 * 的余量。**不许无限等**：`stop()` 的调用点之一是 `SIGTERM` 的处理器，等不完就是
 * 进程收到 `SIGTERM` 之后不退出——而那时用户唯一的下一步是 `SIGKILL`，
 * 那一刀会把这里想保住的东西（会话锁交还）连根切掉。
 */
export const DEFAULT_QUIESCE_TIMEOUT_MS = 5_000;

export interface ScheduleLoopController {
  /** 手动推一拍并等它跑完。定时器走的是同一条路。 */
  tick(): Promise<void>;
  /** 停表。可以重复调用。 */
  stop(): void;
  /**
   * **等在飞的都落地**：还没跑完的那一轮，以及已经交出去、还没被 `host.submit`
   * 受理的那些交付。
   *
   * ## 为什么 `stop()` 不够
   *
   * `stop()` 只置 `stopped=true` 并停表，对**已经在跑的那一轮**和**已经交出去的
   * dispatch** 没有任何约束（后者刻意不被 await，文件头第一条）。于是一次干净的
   * `daemon.stop()` 之后盘上会躺着一把 pid 已死的会话锁：交付赶在
   * `releaseSessionLocks()` 之后才取到那把锁，而进程随即退出。
   *
   * 那把锁的代价不是"锁死了"（存活性判定接管得了），是**正常关机与崩溃在盘上长得
   * 一模一样**——`shutdownHost` 那段注释里说的"留在盘上的锁才说明上次不是正常退出"
   * 当场失效，而那是桌面端 sidecar 崩掉之后唯一剩下的线索。
   *
   * **有超时，且超时不是错误**：超时之后照常返回，让收场继续走下去。
   */
  quiesce(timeoutMs?: number): Promise<void>;
}

/**
 * 错过的窗口留痕时那句话。
 *
 * **不指任何界面位置**，理由与 `wiring.ts` 的 `SCHEDULER_ABSENT` 一字不差：用户此刻
 * 没有任何可执行的下一步（本产品没有"立即运行一次"这条通道），硬编一个"请到某处点
 * 什么"会指向一个不存在的动作。说清发生了什么、为什么、以及接下来会怎样就够。
 *
 * **措辞不再是「后台服务当时未运行」**。那句话的成因已经不成立了：从前它描述的是
 * "整块功能没实现"，而现在服务是在运行的，窗口错过的成因换成了机器休眠、一次判定
 * 拖得过久、或任务本身刚被启用。写一句已知为假的话比不写更糟。
 */
const MISSED_DETAIL =
  '该次触发时间已超出允许的延迟范围，本次执行已跳过；错过的执行不会补跑，' +
  '该任务将在下一个触发时间正常执行。';

/** 一次 tick 里错过的窗口被 `MAX_MISSED_WINDOWS` 截断时，补上的那一句。 */
const MISSED_TRUNCATED_SUFFIX = '更早的触发同样已跳过。';

/**
 * 交给执行那一侧时留的痕。
 *
 * 状态是 `claimed` 而不是 `succeeded`：这一刻只知道"这次触发被认领了、已交出去"，
 * 运行的结局归执行那一侧写。把它记成成功是无人值守里最贵的那种错——屏幕上写着跑过了，
 * 而它可能一秒后就失败了。
 */
const CLAIMED_DETAIL = '已到达触发时间，本次执行已提交。';

/**
 * 交付没成时那句话。
 *
 * **把底层那条消息原样带上**：这一层不认识失败的成因（没绑工作区、模型档案不存在、
 * 会话锁被别人握着都会走到这里），自己编一句概括只会把唯一说得清的那句话丢掉。
 * `HostError` 的消息本来就是按三段式写的，带上它比换成一句泛泛的"执行失败"有用得多。
 */
function failedDetail(error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error);
  return `本次执行未能启动：${reason}`;
}

const defaultSchedule: ScheduleTimerSeam = (fn, intervalMs) => {
  const timer = setInterval(fn, intervalMs);
  timer.unref?.();
  return () => {
    clearInterval(timer);
  };
};

/** 没有游标的那一档。`evaluateSchedule` 自己的规矩：没有历史就没有"错过"可言。 */
const FRESH_CURSOR: ScheduleCursor = { lastEvaluatedEpochMs: null };

/**
 * 留一条痕。**幂等靠 `claimRun`**：它先查"这个窗口处置过没有"再写，
 * 处置过就返回 `null`，于是同一个窗口不会留下两条记录。
 */
async function mark(
  options: ScheduleLoopOptions,
  task: AutomationTask,
  window: ScheduleWindow,
  status: AutomationRunInput['status'],
  detail: string,
): Promise<boolean> {
  const claimed = await options.store.claimRun({
    task,
    windowKey: window.idempotencyKey,
    status,
    detail,
  });
  return claimed !== null;
}

/**
 * 一条任务的一拍。
 *
 * 顺序是**先留错过的痕、再处置到点的那一个**：反过来的话，一次交付把后面的留痕
 * 推到下一拍，而下一拍的游标已经越过那些窗口，痕就永远丢了。
 */
async function stepTask(
  options: ScheduleLoopOptions,
  task: AutomationTask,
  decision: ScheduleDecision,
  /** 把这条在飞的交付登记进"还没落地"的账上，好让 `quiesce()` 等得到它。 */
  track: (work: Promise<unknown>) => void,
): Promise<void> {
  const report = (error: unknown): void => options.onError?.(error);
  for (const [index, window] of decision.missed.entries()) {
    // 截断的那一句只挂在**最早**的那一条上：它是清单的边界，也就是"更早的还有"这句话
    // 唯一说得通的位置。
    const truncated = decision.missedTruncated && index === 0;
    await mark(
      options,
      task,
      window,
      'skipped',
      truncated ? `${MISSED_DETAIL}${MISSED_TRUNCATED_SUFFIX}` : MISSED_DETAIL,
    );
  }
  const due = decision.due;
  if (due === null) {
    return;
  }
  if (!(await mark(options, task, due, 'claimed', CLAIMED_DETAIL))) {
    // 这个窗口已经被处置过——同一个窗口不许触发两次。
    return;
  }
  /*
   * **不 await**（文件头第一条）。一次两小时的运行不许占住这一拍，否则
   * `markScheduled()` 停摆，服务把自己判成卡死，而它正干着用户交代的事。
   *
   * 失败要有两个落点：一条 fire-and-forget 的 rejection 在 Node 22 上会把整个进程
   * 干掉，而只记进日志的话，盘上那条"已提交"就成了一句永远不会被更正的假话。
   *
   * **但它要被登记下来**（`track`）：不 await 不等于收场时可以不管它。整条链
   * （交付 + 失败时那条补记）落地之前 `quiesce()` 不返回，理由见那边。
   */
  track(
    Promise.resolve(options.dispatch(task, due)).catch((error: unknown) => {
      report(error);
      return options.store
        .appendRun({
          task,
          windowKey: due.idempotencyKey,
          status: 'failed',
          detail: failedDetail(error),
        })
        .catch(report);
    }),
  );
}

/**
 * 耗尽的任务**写回停用**（单次任务跑完就是这个形态，`types.ts` 明写"跑完自动停用"）。
 *
 * ## 它保证什么、不保证什么
 *
 * `DocStore.write` 是**后写胜、没有 CAS**（`store/types.ts` 明写），而这里是一次
 * read-modify-write——tasks §5.4 点名的正是这个坑。逐条说清能保证到哪一步：
 *
 * - **"不会重跑"不靠它**。那件事由幂等键 + 只追加的运行记录保证（`types.ts` 的
 *   `idempotencyKeyOf` 上写着"不能靠写回停用兜底"）。**这一步只管界面上那句话是不是
 *   真的**——停用写丢了，任务在列表里仍显示"已启用"，但它一次都不会再跑。
 * - **进程内不会自己跟自己抢**：一拍没跑完下一拍进不来（重入闸），而一轮里每条任务
 *   顺序处理。
 * - **跨进程由单实例互斥挡着**：一个数据根同一时刻只许有一个后台服务。
 * - **挡不住的是"用户正好在这一刻保存了这条任务"**：两次写谁后落谁赢。用户的写赢了，
 *   这条任务就还挂着"已启用"——而下一拍会再判一次耗尽、再写一次，**最终一致**。
 *   反过来我们的写赢了，用户那次编辑丢失。这是 `DocStore` 没有 CAS 的直接后果，
 *   本模块消不掉它。
 *
 * **先读再写而不是拿手里那份改**：手里那份是这一拍开头读的，中间隔着一整轮的
 * `await`。拿它写回去等于把这段时间里用户的任何编辑整份盖掉，而重读把窗口收窄到
 * "读完到写完"这一小段。收窄不等于消除，但两者的量级差得很远。
 */
async function disableExhausted(options: ScheduleLoopOptions, taskId: string): Promise<void> {
  const fresh = await options.store.readTask(taskId);
  // 已经被删掉、或已经是停用的，就没有可做的事——不要平白写一次盘。
  if (fresh === null || !fresh.enabled) {
    return;
  }
  await options.store.writeTask({ ...fresh, enabled: false });
}

/** 还没落地的那些：登记进去，收场时等它们。 */
interface InFlightBook {
  track(work: Promise<unknown>): void;
  quiesce(timeoutMs?: number): Promise<void>;
}

/**
 * 造一本"还没落地"的账。
 *
 * 登记的是**已经被兜住的**那一份（两条腿都不再抛），于是它自己永远不会变成一条
 * 无人处理的 rejection——把炸弹从一处挪到另一处不算修。
 */
function createInFlightBook(report: (error: unknown) => void): InFlightBook {
  const inFlight = new Set<Promise<void>>();
  return {
    track: (work) => {
      const tracked: Promise<void> = Promise.resolve(work).then(
        () => {
          inFlight.delete(tracked);
        },
        (error: unknown) => {
          inFlight.delete(tracked);
          report(error);
        },
      );
      inFlight.add(tracked);
    },
    /**
     * 循环着等而不是一次 `allSettled`：一条链落地的过程中可能又登记出新的
     * （失败时那条补记就挂在交付链上）。超时那条腿用的是一次真定时器——它等的是
     * "**对面还没好**"这个结论本身，不是 `rules/coding-standards.md` 禁的那种
     * "睡 N 毫秒然后直接断言"。
     */
    quiesce: async (timeoutMs: number = DEFAULT_QUIESCE_TIMEOUT_MS): Promise<void> => {
      let expire: NodeJS.Timeout | undefined;
      const expired = new Promise<'timeout'>((resolve) => {
        expire = setTimeout(() => {
          resolve('timeout');
        }, timeoutMs);
        expire.unref?.();
      });
      try {
        while (inFlight.size > 0) {
          const settled = await Promise.race([
            Promise.allSettled([...inFlight]).then(() => 'settled' as const),
            expired,
          ]);
          if (settled === 'timeout') {
            return;
          }
        }
      } finally {
        clearTimeout(expire);
      }
    },
  };
}

/**
 * 坏文档的留痕器：**同一份坏文档不许每一拍都刷一条**（文件头第四之二条）。
 *
 * 键是「文档位置 + 那条错的措辞」而不是只有位置：用户把一处改对、另一处还错着时，
 * 那是一条**新的**线索，不该被上一条压住。
 */
function createBrokenReporter(
  report: (error: unknown) => void,
): (failures: readonly AutomationTaskFailure[]) => void {
  let reported: ReadonlySet<string> = new Set();
  const keyOf = (failure: AutomationTaskFailure): string => {
    const reason = failure.error instanceof Error ? failure.error.message : String(failure.error);
    return `${failure.key} ${reason}`;
  };
  return (failures) => {
    const seen = new Set(failures.map(keyOf));
    for (const failure of failures) {
      if (!reported.has(keyOf(failure))) {
        // 原样转出去，不概括：那条错自己带着文件位置与"请修正该文件后重试"。
        report(failure.error);
      }
    }
    reported = seen;
  };
}

/**
 * 「这一块开着吗」问不出来时的留痕器：**同一条读不出来不许每一拍刷一条**。
 *
 * 理由与 {@link createBrokenReporter} 一字不差，连算术都是同一个：30 秒一拍、一天
 * 2880 条，五 MiB 的轮转日志九天就把别的线索挤没了——而那些线索正是这份日志存在的
 * 理由。这一条的成因还更容易长期赖着：一份改坏的 `capabilities/disabled.json` 每一拍
 * 都读不回来，用户不动它就永远如此。
 *
 * **与坏文档那份的差别只在输入形状。** 那边每一拍交的是一整份清单，于是"修好了"
 * 表现为清单变空；这边每一拍只有"问出来了"与"问不出来"两种，于是"修好了"要显式调
 * {@link SwitchReporter.settled}。语义两边相同：第一次报、措辞变了再报、中间恢复过
 * 一次之后重新出现再报。
 */
interface SwitchReporter {
  /** 这一拍问不出来。同一条措辞连着出现，只报最前面那一条。 */
  failed(error: unknown): void;
  /** 这一拍问出来了：把记忆清掉——下次再坏是一条**新的**线索，不该被旧的压住。 */
  settled(): void;
}

function createSwitchReporter(report: (error: unknown) => void): SwitchReporter {
  /** 上一拍那条的措辞；问得出来时为 `undefined`。 */
  let reported: string | undefined;
  return {
    failed: (error) => {
      const reason = error instanceof Error ? error.message : String(error);
      if (reported !== reason) {
        // 原样转出去，不概括——与坏文档那条同一条规矩。
        report(error);
      }
      reported = reason;
    },
    settled: () => {
      reported = undefined;
    },
  };
}

/**
 * 问一次「这一块能力此刻开着吗」。**不提供接缝即恒开**；**问不出来也按开着算**。
 *
 * 后半句的极性是抄来的，不是临时定的：`readDisabledCapabilities` 那条既有裁决写着
 * "读不出来即当作没关过——这份文档不是安全边界"。反过来的话，一次读盘失误会安静地
 * 关掉一整块功能，而界面上那一格仍写着"已启用"。
 *
 * 那条错**经 {@link SwitchReporter} 报出去**，不直接调 `report`：理由见那边。
 */
async function blockEnabled(
  options: ScheduleLoopOptions,
  reporter: SwitchReporter,
): Promise<boolean> {
  if (options.enabled === undefined) {
    return true;
  }
  try {
    /*
     * **`await` 在 try 里面**：这条接缝的返回值允许是一个 promise（那一侧可能真要读盘），
     * 而 `return options.enabled()` 会把一次 reject 从这个 catch 底下漏过去——漏出去的
     * 落点是定时器回调，Node 22 对一条无人处理的 rejection 的反应是把整个服务干掉。
     */
    const answer = await options.enabled();
    reporter.settled();
    return answer;
  } catch (error: unknown) {
    reporter.failed(error);
    return true;
  }
}

/**
 * 出示的那把锁真的在手里吗。**不在就当场抛，不是安静地不起**。
 *
 * 抛的是一条给装配者看的话（它的落点是后台服务的 stderr 与排障日志，读者不是用户）：
 * 安静地返回一个不转的控制器，得到的是一台"定时任务一条都不跑，而界面上每一条都写着
 * 下次运行时间"的机器——那正是这一整块能力最坏的失败方式。
 *
 * 判据是运行期的，不只是类型：类型那一层挡的是"把抢不到的结果递进来"，这一层挡的是
 * `as` 出来的、以及从 JS 那一侧递进来的。两层都要。
 */
function assertHolding(lock: ScheduleLoopLock): void {
  const held = lock as Partial<ScheduleLoopLock> | undefined;
  if (held?.ok !== true || typeof held.release !== 'function') {
    throw new Error(
      '定时任务调度循环未启动：起循环要出示本进程持有的单实例锁，而这次没有拿到它。' +
        '两个进程同时跑这个循环会让同一个触发窗口被认领两次、任务执行两遍，' +
        '而沿途没有任何一处会报错。请在取到单实例锁之后再起循环。',
    );
  }
}

export function startScheduleLoop(options: ScheduleLoopOptions): ScheduleLoopController {
  /*
   * **排在一切之前**：抛在这一行之后的话，定时器已经排上了，一个"起失败了"的循环
   * 仍然每拍都在跑。
   */
  assertHolding(options.lock);
  const schedule = options.schedule ?? defaultSchedule;
  /** 每条任务判到哪了。**内存里，一个进程一份**（文件头第五条）。 */
  const cursors = new Map<string, ScheduleCursor>();
  const state = { running: false, stopped: false };

  const report = (error: unknown): void => {
    options.onError?.(error);
  };

  /** 还没落地的那些：正在跑的那一轮，以及已经交出去的每一条 dispatch 链。 */
  const { track, quiesce } = createInFlightBook(report);
  const reportBroken = createBrokenReporter(report);
  const reportSwitch = createSwitchReporter(report);

  /**
   * 一轮。**跑完才返回 `true`**，返回 `true` 才报数。
   *
   * 单条任务出岔子逐条兜住，读不回来的那些也一样（文件头第四条）；`scanTasks()`
   * **自己抛**则整轮作废——那不是"某一条坏了"，那是整个任务目录读不动，
   * 调度确实没推进，报数会掩盖掉一次真的故障。
   */
  const runRound = async (): Promise<boolean> => {
    if (!(await blockEnabled(options, reportSwitch))) {
      /*
       * 用户把这一块关掉了。**当拍就不再交付**，而且照常报数——理由见文件头第六条。
       * 游标一起清掉：重新启用等同于一次重启，"没有历史就没有错过可言"。
       */
      cursors.clear();
      return true;
    }
    let scan: AutomationTaskScan;
    try {
      scan = await options.store.scanTasks();
    } catch (error: unknown) {
      report(error);
      return false;
    }
    reportBroken(scan.failures);
    for (const task of scan.tasks) {
      if (!task.enabled) {
        // 停用的任务不进调度层：它没有"这一次"，也不该留下任何痕。
        continue;
      }
      try {
        const cursor = cursors.get(task.taskId) ?? FRESH_CURSOR;
        /*
         * 时区取**任务自己那一格**，不新造第二个时间源。
         *
         * 一个人可以有跑在两个时区上的两条任务（北京时间九点的晨报、纽约时间九点的
         * 对账），拿一个全局时区去判会把其中一条判到错误的时刻，且沿途没有任何一处
         * 会说。`automationTimeZone()` 的值已经在 `store.ts` 落进这一格了。
         */
        const decision = evaluateSchedule(task, cursor, {
          epochMs: options.now(),
          timeZone: task.timeZone,
        });
        await stepTask(options, task, decision, track);
        if (decision.exhausted) {
          /*
           * 此后不会再有任何窗口（单次任务跑完、或过了生效区间末端）。
           *
           * **这一拍必然不是刚触发的那一拍**：`evaluateSchedule` 把 `exhausted` 定义成
           * `due === null && next === null`，也就是"到点的那个还没跑"时它恒为假
           * （那边注释写着"否则调用方会在运行之前就把任务停用"）。所以停用永远发生在
           * 触发之后的下一拍，不会把一次还没跑的运行掐掉。
           */
          await disableExhausted(options, task.taskId);
        }
        // 游标只在这条任务**判完并处置完**之后才推进：中途抛了就不推进，
        // 那些窗口下一拍还在 `(游标, 现在]` 里，不会被静默吞掉。
        cursors.set(task.taskId, decision.cursor);
      } catch (error: unknown) {
        report(error);
      }
    }
    return true;
  };

  const tick = async (): Promise<void> => {
    if (state.stopped || state.running) {
      // 上一拍还没跑完：整拍跳过，**且不报数**（文件头第二条）。
      return;
    }
    state.running = true;
    try {
      if (await runRound()) {
        /*
         * **报数这一步自己也得兜住。** 它的调用点之一是定时器回调（`void tick()`），
         * 抛出去就是一条无人处理的 rejection，而 Node 22 对它的反应是把整个服务
         * 干掉——为了记一次"这一轮跑完了"而杀死进程，恰好是这套东西存在的反面。
         */
        try {
          options.onRoundComplete();
        } catch (error: unknown) {
          report(error);
        }
      }
    } finally {
      state.running = false;
    }
  };

  const stopTimer = schedule(() => {
    // 这一拍本身也进"还没落地"的账：收场时先等它跑完，再往下走。
    track(tick());
  }, options.tickIntervalMs);

  return {
    tick,
    quiesce,
    stop: () => {
      if (state.stopped) {
        return;
      }
      state.stopped = true;
      stopTimer();
    },
  };
}
