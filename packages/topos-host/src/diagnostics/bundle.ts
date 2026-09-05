/**
 * **组一份诊断包**：把用户挑中的那些，此刻在盘上的样子凑成一个对象。
 *
 * 落盘、命名与揭示在 `./export.ts`；扫清单在 `./targets.ts`；读会话在 `./sessions.ts`。
 * 这里只做一件事——**决定包里有什么**。
 *
 * ## 选择怎么解释
 *
 * 三档，判别式写在包自己身上（`selection`）：
 *
 *  - **两样都没给** → 全导。这是这份包此前唯一的形态，也是用户说不清"是哪条任务"时
 *    唯一对的做法。
 *  - **给了任务** → 那些任务的定义原文、运行记录，**以及它们每一次运行开出来的会话**。
 *    最后这一项是这次改动的全部理由：运行记录只说得出"跑过、结局是什么"，说不出
 *    这次运行读了什么、调了什么、错在哪。
 *  - **给了对话** → 那些对话的完整事件流，连同它们派出去的子会话。
 *
 * 两样可以同时给，结果取并集。**给了空数组不等于没给**：用户可能只勾了对话、一条
 * 定时任务都没勾，那时"任务那一组是空的"是他的明确意思，不是缺省。
 *
 * ## 为什么 `selection` 要写进文件里
 *
 * 一份只有三条任务的包，与一份这台机器上本来就只有三条任务的包，**打开之后长得
 * 一模一样**。读包的人第一个要问的就是"这是全部吗"，而只有导出那一刻说得出答案。
 *
 * ## 运行记录只读一遍
 *
 * 选中的任务的运行记录要用两次：写进包里，以及推出它们那些会话的标识。分两趟读的话，
 * 两趟之间落下的一条新记录会让包里的运行数与会话数对不上——而排障的人正是拿这两样
 * 互相印证的。
 */
import { windowStartOfKey, type AutomationRunRecord } from '@topos/plugin-automation';
import {
  automationTimeZone,
  resolveSchedulerStatus,
  type AutomationRawTask,
  type AutomationStore,
} from '@topos/plugin-automation/node';

import { automationRefOfSessionId, automationSessionIdOf } from '../automation/dispatch.js';
import {
  automationSchedulerProbeFor,
  automationStoreFor,
  reportSchedulerProbeFailure,
} from '../automation/wiring.js';
import { doctorCheck } from '../doctor-check.js';
import { daemonHeartbeatPath, readHealth } from '../health/index.js';
import type { ToposHost } from '../host.js';
import { isDerivedSessionId } from '../session-logs.js';

import {
  collectSessions,
  indexSessions,
  type ExportedSession,
  type SessionRef,
} from './sessions.js';
import { toolFailuresOf, type ExportedToolFailure } from './tool-failures.js';

/**
 * 包格式的版本。读这份包的人据它判断自己认不认得里面的字段。
 *
 * **3**：增加了 `toolFailures`——上面那些会话里失败的工具调用摊平成的一张表。
 * 加字段而不改既有字段的含义，所以老的读法在新包上照样成立；抬版本是为了让"这份包
 * 里有没有那张表"答得出来，而不是靠试探某个键在不在。
 */
export const DIAGNOSTICS_BUNDLE_VERSION = 3;

/**
 * 包的种类标记。**写在文件里**：一份 JSON 躺在下载目录里时，它是唯一说得出自己是
 * 什么的东西。
 *
 * 从 `topos.automation.diagnostics` 换过名字：这份包早已不只装定时任务了，而一个
 * 名叫 automation 的东西里躺着手工开的对话正文，会让读包的人以为自己拿错了文件。
 */
export const DIAGNOSTICS_BUNDLE_KIND = 'topos.diagnostics';

/** 这次要导哪些。**两样都缺席即全导**（理由见文件头）。 */
export interface DiagnosticsSelection {
  readonly taskIds?: readonly string[] | undefined;
  readonly sessionIds?: readonly string[] | undefined;
}

interface BundleEnvironment {
  readonly platform: string;
  readonly nodeVersion: string;
  readonly hostTimeZone: string;
  readonly nowEpochMs: number;
  readonly home: string;
  readonly userId: string;
  readonly pid: number;
}

/**
 * 一条任务的运行记录。
 *
 * **读不出来时 `records` 是空的，说明落在 `note` 上**——曾经把那句说明塞进 `records`
 * 数组里，于是读包的人看到的是"这条任务有 1 条运行记录"，得逐条翻找有没有 `note`
 * 才发现它根本不是记录。那个形状还打破了本文件亲口立的规矩：回执上的计数不把那条
 * 说明算进去，而文件里的数组却有一个元素。
 */
export interface ExportedRuns {
  readonly taskId: string;
  readonly records: readonly AutomationRunRecord[];
  readonly note?: string;
}

/**
 * 包里一条任务的样子。
 *
 * 与存储层那份（`AutomationRawTask`）只差一个名字：那边叫 `key`（`DocStore` 的术语），
 * 这里叫 `path`——读这份包的人多半不认识"文档键"是什么，但看得懂位置。
 *
 * **它是相对数据根的位置**，不是绝对路径：数据根本身在 `environment.home` 里，
 * 两者一拼就是绝对路径，而相对那一半换台机器仍然对得上。
 */
export interface ExportedTask {
  readonly taskId: string;
  readonly path: string;
  readonly raw?: string;
  readonly parseError?: string;
  readonly savedAtEpochMs?: number;
}

/** 这份包导的是什么。**判别式，不是一个可空的数组**（理由见文件头）。 */
export interface ExportedSelection {
  readonly all: boolean;
  readonly taskIds: readonly string[];
  readonly sessionIds: readonly string[];
  /**
   * 勾中了、但**导出这一刻盘上已经没有**的那些任务标识。
   *
   * 用户挑完清单、弹窗还开着的时候从「定时任务」页删掉其中一条，再点导出——那条
   * 任务不进 `tasks`、不进 `runs`、它的会话也不进 `sessions`。少了这一格，
   * **没有任何一处说得出少了它**：读包的人得自己拿 `taskIds` 与 `tasks[]` 对差集
   * 才发现。`diagnostics-rpc.ts` 的文件头亲口立过这条纪律（"用户勾了五条、包里只有
   * 四条，而没有任何一处说得出少的是哪一条"），这里把它落到实处。
   */
  readonly missingTaskIds: readonly string[];
}

/**
 * 一份诊断包。**字段名就是它在文件里的样子**——读这份包的人（以及将来写解析器的人）
 * 看的就是这个类型。
 */
export interface DiagnosticsBundle {
  readonly kind: string;
  readonly version: number;
  readonly exportedAt: number;
  readonly selection: ExportedSelection;
  readonly environment: BundleEnvironment;
  /** 环境自检那三项。取不到时是一句说明，不是一个假的通过。 */
  readonly doctor: unknown;
  /** 后台服务此刻的处境（`AutomationSchedulerStatus`）。 */
  readonly scheduler: unknown;
  /** 心跳记录的原样判定。没有后台服务时是"读不到"那一档。 */
  readonly heartbeat: unknown;
  /**
   * 这一趟根本打不开的工作区。**非空即包里的对话是不全的**，而读包的人必须说得出
   * 这件事：它们底下有几条会话在这种情形下无从知道，不是"零条"。
   */
  readonly unreadableWorkspaces: readonly string[];
  readonly tasks: readonly ExportedTask[];
  readonly runs: readonly ExportedRuns[];
  readonly sessions: readonly ExportedSession[];
  /**
   * 上面那些会话里**失败的工具调用**，摊平成一张表，按「会话，流内序号」排。
   *
   * 这一节不带来任何新事实——每一条都能在 `sessions[].records` 里找到原件。它省掉的是
   * 取用的代价：「哪些工具在报错」是排障时最常问的一句，而在几千条事件里自己筛一遍才
   * 答得出的话，这份包就只有写脚本的人用得动。
   *
   * **表上没有时刻**：协议里就没有（`ToolFinishedEvent` 与 `StoredRecord` 都不带），
   * 所以这里不声称先后。完整理由与另一条路（给事件加 `at?`）见 `./tool-failures.ts`。
   */
  readonly toolFailures: readonly ExportedToolFailure[];
}

/** 这一份包连同几个从同一次读取里数出来的计数。 */
export interface BundleTally {
  readonly bundle: DiagnosticsBundle;
  readonly runCount: number;
  readonly sessionCount: number;
}

function exportedTaskOf(row: AutomationRawTask): ExportedTask {
  const { key, ...rest } = row;
  return { ...rest, path: key };
}

/**
 * 取一样**佐证**，出岔子就换成一句说明。
 *
 * 不把错误对象原样塞进去：它序列化之后常常是一个空对象（`Error` 的字段不可枚举），
 * 而一个空对象比一句"没取到"更难看懂。
 */
/**
 * 后台服务状态那一格，**连同"问的时候出了什么岔子"一起**。
 *
 * `resolveSchedulerStatus` 对探针抛出来的错是吞掉后降级（交出"答不上来"那一档），
 * 于是 {@link tolerate} 永远看到一次成功——**这份包里那一格从前只有结论、没有原因**。
 * 而降级时那句用户可见的话（`SCHEDULER_SILENT`）指的正是这份包：用户照着「请到
 * 设置 → 诊断查看」走过来，看到的是一句同样答不上来的话，而真正的原因谁都没写下来。
 *
 * 探针不抛时这一格与从前逐字相同（不塞一个空数组进去）：排障的人扫这份包，多出来的
 * 每一个恒为空的字段都是一次白读。
 */
async function schedulerFactOf(host: ToposHost): Promise<unknown> {
  const probeErrors: string[] = [];
  const status = await resolveSchedulerStatus(automationSchedulerProbeFor(host), (error) => {
    probeErrors.push(error instanceof Error ? error.message : String(error));
    reportSchedulerProbeFailure(error);
  });
  return probeErrors.length === 0 ? status : { ...status, probeErrors };
}

async function tolerate<T>(what: string, take: () => Promise<T>): Promise<T | { note: string }> {
  try {
    return await take();
  } catch (error: unknown) {
    return { note: `${what}未能取到：${error instanceof Error ? error.message : String(error)}` };
  }
}

/** 每条任务的运行记录。**一条读不出来不拖垮其余**——这份包的价值就在于尽量全。 */
async function runsOf(
  store: Pick<AutomationStore, 'listRuns'>,
  taskIds: readonly string[],
): Promise<{ readonly rows: readonly ExportedRuns[]; readonly total: number }> {
  const rows: ExportedRuns[] = [];
  let total = 0;
  for (const taskId of taskIds) {
    const records = await tolerate(`任务「${taskId}」的运行记录`, () => store.listRuns(taskId));
    /*
     * 收窄用 `'note' in`，不用 `Array.isArray`：后者对 `readonly T[]` 不收窄 else
     * 那一支（TS 的已知形状），于是那一支里仍然是个联合类型。
     */
    if ('note' in records) {
      rows.push({ taskId, records: [], note: records.note });
      continue;
    }
    total += records.length;
    rows.push({ taskId, records });
  }
  return { rows, total };
}

/**
 * 一条运行记录对应哪条会话，推不出来即 `undefined`。
 *
 * 走 `windowStartOfKey` + `automationSessionIdOf` 两个**产线自己的**函数，不在这里
 * 拼字符串：格式改动那天，抄一份字面量的实现会悄悄不认，而症状只是"包里少了会话"。
 */
function sessionRefOfRun(record: AutomationRunRecord): SessionRef | undefined {
  const start = windowStartOfKey(record.windowKey);
  if (start === undefined) {
    return undefined;
  }
  return {
    sessionId: automationSessionIdOf(record.taskId, start),
    // 快照里那个工作区只是**推测**；盘上找得到时以盘上为准（`collectSessions`）。
    workspaceId: record.task.workspaceId ?? '',
    automationTaskId: record.taskId,
    // **有一条真实记录背书**，包里才说得出「这次触发留下了运行记录」。
    viaRunRecord: true,
  };
}

/** 按标识去重、保序。同一条会话既被直接勾中、又由某条任务带出来时只装一份。 */
function dedupe(refs: readonly SessionRef[]): readonly SessionRef[] {
  const seen = new Set<string>();
  const out: SessionRef[] = [];
  for (const ref of refs) {
    if (seen.has(ref.sessionId)) {
      continue;
    }
    seen.add(ref.sessionId);
    out.push(ref);
  }
  return out;
}

/** 组一份包，**并把几个计数一并交出来**（理由见文件头最后一节）。 */
export async function bundleOf(
  host: ToposHost,
  at: number,
  selection: DiagnosticsSelection = {},
): Promise<BundleTally> {
  const store = automationStoreFor(host);
  const all = selection.taskIds === undefined && selection.sessionIds === undefined;
  const rawTasks = await store.scanRawTasks();
  const pickedTasks = all
    ? rawTasks
    : rawTasks.filter((row) => (selection.taskIds ?? []).includes(row.taskId));
  const runs = await runsOf(
    store,
    pickedTasks.map((row) => row.taskId),
  );
  const index = await indexSessions(host);
  const knownTaskIds = new Set(rawTasks.map((row) => row.taskId));
  const sessions = await collectSessions(
    host,
    sessionRefsOf(
      all,
      selection,
      runs.rows,
      index,
      knownTaskIds,
      pickedTasks.map((row) => row.taskId),
    ),
    index,
  );
  return {
    bundle: {
      kind: DIAGNOSTICS_BUNDLE_KIND,
      version: DIAGNOSTICS_BUNDLE_VERSION,
      exportedAt: at,
      selection: {
        all,
        taskIds: [...(selection.taskIds ?? [])],
        sessionIds: [...(selection.sessionIds ?? [])],
        // 勾了、但导出这一刻盘上已经没有的那些（理由见 `ExportedSelection`）。
        missingTaskIds: (selection.taskIds ?? []).filter((taskId) => !knownTaskIds.has(taskId)),
      },
      environment: {
        platform: process.platform,
        nodeVersion: process.version,
        // **宿主自己那个读数**（全仓唯一读系统时区的地方），不在这里另读一次。
        hostTimeZone: automationTimeZone(),
        nowEpochMs: at,
        home: host.process.home,
        userId: host.userId,
        pid: host.pid,
      },
      doctor: await tolerate('环境自检', () => doctorCheck(host)),
      scheduler: await tolerate('后台服务状态', () => schedulerFactOf(host)),
      heartbeat: await tolerate('后台服务心跳', async () =>
        readHealth({ path: daemonHeartbeatPath(host.process.home), nowEpochMs: at }),
      ),
      unreadableWorkspaces: index.unreadableWorkspaces,
      tasks: pickedTasks.map(exportedTaskOf),
      runs: runs.rows,
      sessions,
      toolFailures: toolFailuresOf(sessions),
    },
    runCount: runs.total,
    /*
     * **只数真读到了内容的那些**，与 `runCount` 同一条口径（`ExportedRuns` 上写着
     * 那条规矩：落 `note` 的不算进计数）。
     *
     * 数 `sessions.length` 的话，回执上「已导出 …、3 段对话」里可能有 2 段其实是
     * 两句"没读到"的说明——而收到文件的人要打开之后才发现。
     */
    sessionCount: sessions.filter((one) => one.note === undefined).length,
  };
}

/** 找会话时用得着的那一小片索引。收窄成这个形状，用例造替身不必铺一整个工作区。 */
interface SessionLookup {
  readonly homeOf: ReadonlyMap<string, string>;
}

/**
 * 这一趟要带走哪些会话。
 *
 * 全导时**照盘上那份索引来**，而不是"全部任务的全部运行"：手工开的对话不属于任何
 * 一条任务，漏掉它们就等于把这份包退回上一版的射程。
 *
 * ## 选中的任务：运行记录与盘上索引**两条路都走，取并集**
 *
 * 只走运行记录的话，`listRuns` 抛错那一档（记录分片损坏）会让这条任务的**全部会话
 * 现场一条都不进包**——而 `ExportedRuns.note` 只说"运行记录未能取到"，一个字都没说
 * "因此它的对话也没带"。这次改动的全部理由恰恰在那一档上安静失效，而那正是最需要
 * 它的一档。
 *
 * 盘上其实救得回来：`auto-<taskId>-*` 那些会话就在索引里，`automationRefOfSessionId`
 * 认得出它们属于谁。反过来只走索引也不行——一次触发留了记录却没留下对话时，索引里
 * 根本没有那条会话，而"它不在"正是要写进包里的结论。
 */
function sessionRefsOf(
  all: boolean,
  selection: DiagnosticsSelection,
  runs: readonly ExportedRuns[],
  index: SessionLookup,
  knownTaskIds: ReadonlySet<string>,
  pickedTaskIds: readonly string[],
): readonly SessionRef[] {
  const fromRuns = runs.flatMap((row) =>
    row.records.map(sessionRefOfRun).filter((ref): ref is SessionRef => ref !== undefined),
  );
  if (all) {
    return dedupe([...everySession(index, knownTaskIds), ...fromRuns]);
  }
  const picked = (selection.sessionIds ?? []).map((sessionId) =>
    refOf(sessionId, index, knownTaskIds),
  );
  /*
   * **挂在"要导哪些任务"上，不挂在"读运行记录"那一步的输出上。**
   *
   * 今天两者等价（`runsOf` 读失败时仍然 push 一整行，taskId 还在）。但把它挂在
   * `runs` 上，等于让"要收哪些会话"依赖读运行记录成不成功——而这一路存在的全部
   * 理由正是"读不成功时也要收得到会话"。哪天 `runsOf` 改成失败即跳过整行，
   * 这个 bug 会原样长回来。
   */
  const wanted = new Set(pickedTaskIds);
  const fromDisk = everySession(index, knownTaskIds).filter(
    (ref) => ref.automationTaskId !== undefined && wanted.has(ref.automationTaskId),
  );
  return dedupe([...picked, ...fromRuns, ...fromDisk]);
}

/**
 * 索引里的每一条，带上它认得出来的来处。
 *
 * **派生日志滤掉**：它们跟着父会话一起走（`collectSessions` 的 `children`）。
 * 各占一行的话，同一份内容会在包里出现两次，而读包的人会以为那是两次不同的运行。
 */
function everySession(index: SessionLookup, knownTaskIds: ReadonlySet<string>): SessionRef[] {
  return [...index.homeOf.keys()]
    .filter((sessionId) => !isDerivedSessionId(sessionId))
    .map((sessionId) => refOf(sessionId, index, knownTaskIds));
}

/**
 * **来处只标"格式对得上**且**盘上真有那条任务"的**，与清单（`targets.ts`）同一条判据。
 *
 * `automationRefOfSessionId` 自己交代过它只回答"格式对得上吗"。少了这一核，一条手工
 * 开的、碰巧叫 `auto-x-1` 的会话会在包里带着 `automationTaskId: "x"` 指向一条不存在
 * 的任务——而同一条会话在清单上是不带来处的。**同一件事在同一次操作里给两个答案**。
 */
function refOf(
  sessionId: string,
  index: SessionLookup,
  knownTaskIds: ReadonlySet<string>,
): SessionRef {
  const taskId = automationRefOfSessionId(sessionId)?.taskId;
  return {
    sessionId,
    workspaceId: index.homeOf.get(sessionId) ?? '',
    ...(taskId !== undefined && knownTaskIds.has(taskId) ? { automationTaskId: taskId } : {}),
  };
}
