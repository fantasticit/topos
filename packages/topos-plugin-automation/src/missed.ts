/**
 * 「应用未运行期间错过了几次」——**推导出来的，不是记下来的**。
 *
 * ## 一、为什么不写记录
 *
 * 既有裁决（落盘游标被否掉的理由）是：一次长停机会在重启时刷出一屏"已跳过"，
 * 那是噪音不是信息。而更硬的一条事实是：**停机期间没有任何进程能写记录**——要写
 * 只能在重启之后补写，那就是在只追加的审计流里**追认一段自己没经历过的历史**。
 *
 * 于是本模块只读不写：它调 {@link AutomationStore.hasRun}，一个字节都不往
 * `EventStore` 里放。用例钉的是「推导前后 `lastSeq` 不变」。
 *
 * ## 二、空白区间的起点从哪来
 *
 * 来自心跳记录的 `beatEpochMs`（`health/record.ts`）——**它就是"应用最后一次运行到
 * 什么时候"这个问题的答案**。本模块不认识心跳文件，也不认识宿主：起点是入参，
 * 由 `automation/wiring.ts` 那条接缝供上（缺席即不推导，见那边）。
 *
 * ## 三、必须取差集
 *
 * `beatEpochMs` 是**最后一拍**，不是最后一次调度，两者最多差一个心跳间隔。那段里
 * 可能有一次触发**真的跑完了**、只是没来得及写下一拍心跳。直接报数会把一次成功的
 * 运行报成"错过"——而那正是这一整轮改动要修的那类错的**镜像版本**：一处说它跑了
 * （运行记录），另一处说它没跑（错过计数），而用户没有任何办法判断该信哪一个。
 *
 * 所以枚举出来的窗口要与 `EventStore` 里那段的运行记录取差集。判据用的是
 * `hasRun`（"这个窗口已被处置过"），因此 `skipped` 同样占位——它已经被处置过了，
 * 不该在下一次启动时再被报一遍。
 *
 * ## 四、日期算术一个字都不在这里
 *
 * 时区、夏令时、相位锚点、生效区间、宽限窗、枚举上限，全部由 `./schedule.ts` 既有的
 * `evaluateSchedule` 回答。本模块只负责**换一个游标喂进去**（`lastEvaluatedEpochMs`
 * 取"最后一次活着"）并把它的 `missed` 过一遍差集。另写一份日期计算的下场是两份判据
 * 迟早漂开，而漂开的那一刻不会有任何一处报错。
 */
import { evaluateSchedule, type ScheduleWindow } from './schedule.js';
import type { AutomationTask } from './types.js';
/*
 * **只有类型，因此本文件仍是浏览器安全的。** `./node/store.js` 住在 Node 那一半
 * （它要 `DocStore` / `EventStore`），而这里要的只是它上面那两个只读方法的形状
 * ——`import type` 编译后整条擦除，`.` 入口不会因此拖进任何 Node 的东西。
 *
 * 另抄一份两个方法的接口也行，代价是同一个契约有了两处声明；引同一份则漂移由
 * 编译器管。两道护栏（`.eslintrc.cjs` 与 `browser-safe-entry.test.ts`）都只拦
 * 值导入，这一条它们放行，而那正是它们该有的判据。
 */
import type { AutomationStore } from './node/store.js';

/**
 * 推导的结果。**`count` 已经取过差集**，不是枚举出来的原始条数。
 */
export interface AutomationMissedRuns {
  /** 空白区间的起点：应用最后一次运行到的时刻。界面据它说"自 X 起"。 */
  readonly sinceEpochMs: number;
  /** 差集之后还剩几次。 */
  readonly count: number;
  /**
   * 这些错过的窗口里**最近的那一个**本该触发的时刻；一次都没错过时缺席。
   *
   * **不拿 0 顶上**：0 是 1970 年，界面把它显示出来是一句自信的假话。
   */
  readonly latestEpochMs?: number;
  /**
   * 枚举被 `MAX_MISSED_WINDOWS` 截断——**更早的窗口同样已经错过，只是没数进去**。
   *
   * 界面据它把"错过 N 次"说成"至少 N 次"。少了这一格，一次长停机会得到一个看着
   * 精确、其实封顶的数字，而那个数字没有任何一处说得出它是封顶的。
   */
  readonly truncated: boolean;
}

/**
 * 推导要给的东西。
 *
 * `runs` 只收**只读的那两个方法**：本模块结构上就写不进任何记录，不必靠纪律保证。
 */
export interface MissedRunsInput {
  readonly task: AutomationTask;
  /** 应用最后一次运行到的时刻（心跳的 `beatEpochMs`）。 */
  readonly lastAliveEpochMs: number;
  /** 当下的墙钟。**入参不是环境**。 */
  readonly nowEpochMs: number;
  readonly runs: Pick<AutomationStore, 'hasRun' | 'countRuns'>;
}

/**
 * 这个任务在空白区间里**没跑成的**那些窗口。
 *
 * 先问一次 `countRuns`（走 `EventStore.lastSeq`，O(1)）：一条从没跑过的任务不必为
 * 每个窗口各扫一遍整条流去得到同一个"没有"。
 */
async function unrunOf(
  input: MissedRunsInput,
  windows: readonly ScheduleWindow[],
): Promise<readonly ScheduleWindow[]> {
  if (windows.length === 0 || (await input.runs.countRuns(input.task.taskId)) === 0) {
    return windows;
  }
  const out: ScheduleWindow[] = [];
  for (const window of windows) {
    if (!(await input.runs.hasRun(input.task.taskId, window.idempotencyKey))) {
      out.push(window);
    }
  }
  return out;
}

/**
 * 推导一条任务在空白区间里错过了几次。**答不出来时返回 `undefined`**（两档）。
 *
 * 停用的那一档不是"零次"：它本来就不会跑，给它扣一个错过次数是凭空造一条坏消息，
 * 而一句凭空的坏消息比缺席难查得多（与 `windowStartOfKey` 不拿 0 顶上同一条理由）。
 *
 * **到点（还在宽限窗里）的那个窗口不算错过**：调度主循环醒来之后会执行它，报成
 * 错过就是在它跑起来之前先说它没跑。这一格由 `evaluateSchedule` 自己分开
 * （`due` 与 `missed` 是两个字段），本模块只取后者。
 */
export async function deriveMissedRuns(
  input: MissedRunsInput,
): Promise<AutomationMissedRuns | undefined> {
  const { task, lastAliveEpochMs, nowEpochMs } = input;
  if (!task.enabled) {
    return undefined;
  }
  /*
   * "最后一次活着"落在现在之后：时钟被调过、或那份心跳来自另一台机器。
   *
   * **这一档是缺席，不是零。** 倒着数一遍会得到一串负区间里的窗口，那是编出来的；
   * 但报零同样是编出来的——零的意思是"这段空白里一次都没错过"，而此刻连"这段空白"
   * 有多长都答不上来（起点在终点之后）。心跳若来自另一台机器，那台机器上错过了几次
   * 我们更是无从知道。**两句话我们都说不出口，于是一句都不说。**
   *
   * 与停用那一档共用 `undefined` 是刻意的：调用方要做的事完全相同（`automation-rpc.ts`
   * 的 `listRows` 不给那一行挂 `missedRuns`，界面于是不画那条提示）。两档要分开的
   * 那一天，分的应该是**说给用户的话**，那属于界面层，不是这里。
   */
  if (lastAliveEpochMs >= nowEpochMs) {
    return undefined;
  }
  const decision = evaluateSchedule(
    task,
    { lastEvaluatedEpochMs: lastAliveEpochMs },
    { epochMs: nowEpochMs, timeZone: task.timeZone },
  );
  // `missed` 按时间升序，最后一个就是最近的那一次。
  const unrun = await unrunOf(input, decision.missed);
  const latest = unrun[unrun.length - 1];
  return {
    sinceEpochMs: lastAliveEpochMs,
    count: unrun.length,
    ...(latest === undefined ? {} : { latestEpochMs: latest.startEpochMs }),
    truncated: decision.missedTruncated,
  };
}
