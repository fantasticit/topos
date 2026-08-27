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
import { automationRefOfSessionId, automationSessionIdOf } from '../automation/dispatch.js';
import { windowStartOfKey } from '../automation/schedule.js';
import type {
  AutomationRawTask,
  AutomationRunRecord,
  AutomationStore,
} from '../automation/store.js';
import {
  automationSchedulerProbeFor,
  automationStoreFor,
  hostAutomationTimeZone,
  resolveSchedulerStatus,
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

/** 包格式的版本。读这份包的人据它判断自己认不认得里面的字段。 */
export const DIAGNOSTICS_BUNDLE_VERSION = 2;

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
  const sessions = await collectSessions(
    host,
    sessionRefsOf(all, selection, runs.rows, index),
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
      },
      environment: {
        platform: process.platform,
        nodeVersion: process.version,
        // **宿主自己那个读数**（全仓唯一读系统时区的地方），不在这里另读一次。
        hostTimeZone: hostAutomationTimeZone(),
        nowEpochMs: at,
        home: host.process.home,
        userId: host.userId,
        pid: host.pid,
      },
      doctor: await tolerate('环境自检', () => doctorCheck(host)),
      scheduler: await tolerate('后台服务状态', () =>
        resolveSchedulerStatus(automationSchedulerProbeFor(host)),
      ),
      heartbeat: await tolerate('后台服务心跳', async () =>
        readHealth({ path: daemonHeartbeatPath(host.process.home), nowEpochMs: at }),
      ),
      unreadableWorkspaces: index.unreadableWorkspaces,
      tasks: pickedTasks.map(exportedTaskOf),
      runs: runs.rows,
      sessions,
    },
    runCount: runs.total,
    sessionCount: sessions.length,
  };
}

/**
 * 这一趟要带走哪些会话。
 *
 * 全导时**照盘上那份索引来**，而不是"全部任务的全部运行"：手工开的对话不属于任何
 * 一条任务，漏掉它们就等于把这份包退回上一版的射程。
 */
function sessionRefsOf(
  all: boolean,
  selection: DiagnosticsSelection,
  runs: readonly ExportedRuns[],
  index: { readonly homeOf: ReadonlyMap<string, string> },
): readonly SessionRef[] {
  const fromRuns = runs.flatMap((row) =>
    row.records.map(sessionRefOfRun).filter((ref): ref is SessionRef => ref !== undefined),
  );
  if (all) {
    return dedupe([...everySession(index), ...fromRuns]);
  }
  const picked = (selection.sessionIds ?? []).map((sessionId) => refOf(sessionId, index));
  return dedupe([...picked, ...fromRuns]);
}

/**
 * 索引里的每一条，带上它认得出来的来处。
 *
 * **派生日志滤掉**：它们跟着父会话一起走（`collectSessions` 的 `children`）。
 * 各占一行的话，同一份内容会在包里出现两次，而读包的人会以为那是两次不同的运行。
 */
function everySession(index: {
  readonly homeOf: ReadonlyMap<string, string>;
}): readonly SessionRef[] {
  return [...index.homeOf.keys()]
    .filter((sessionId) => !isDerivedSessionId(sessionId))
    .map((sessionId) => refOf(sessionId, index));
}

function refOf(
  sessionId: string,
  index: { readonly homeOf: ReadonlyMap<string, string> },
): SessionRef {
  const taskId = automationRefOfSessionId(sessionId)?.taskId;
  return {
    sessionId,
    workspaceId: index.homeOf.get(sessionId) ?? '',
    ...(taskId === undefined ? {} : { automationTaskId: taskId }),
  };
}
