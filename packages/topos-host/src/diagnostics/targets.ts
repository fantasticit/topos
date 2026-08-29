/**
 * **导出诊断信息之前那张让用户挑的清单。**
 *
 * ## 为什么先有清单，再有导出
 *
 * 此前那份包是无条件全导的：这台机器上每一条定时任务、连同它们的提示词正文，
 * 一次性写进一个文件。用户要发的往往只是**其中一条**出了问题的任务，而他没有
 * 任何办法只发那一条——于是要么发全部（多发了一堆与本次无关的正文），要么不发。
 *
 * 这一层回答的是"有哪些可挑的"。它**不读任何一份完整日志**：读日志是导出那一步的事，
 * 这里只把名字、时刻与来处凑齐，好让用户认得出哪条是哪条。
 *
 * ## 两组，因为它们是两种东西
 *
 * **定时任务**是配置（用户级、有名字、有启停）；**对话**是发生过的事（属于某个工作区、
 * 只有一串标识）。合成一张平表的话，"名字"这一列对一半的行是空的，而用户挑的时候
 * 分不清自己勾的是"一条会按时跑的规则"还是"一次已经跑完的运行"。
 *
 * ## 三条形状上的决定
 *
 * ### 一、坏掉的那份也列
 *
 * 一份解析不了的任务文档恰恰是排障最想带走的东西。让它在清单上安静地缺席，等于把
 * 唯一的线索弄丢——而用户根本不会发现少了一条。
 *
 * ### 二、工作区打不开只记名，不塌
 *
 * 与 `stats.overview` 同一条：静默跳过会让消费者把「读不到」和「里面是空的」当成
 * 同一件事。清单上少一个工作区的会话时，用户看到的是"我确信开过的那条对话不在这里"。
 *
 * ### 三、来处只标"格式对得上**且**真有那条任务"的
 *
 * 会话标识的格式（`auto-<taskId>-<窗口起点>`）是用户自己也拼得出来的。只按格式标的话，
 * 清单上会出现一行「由定时任务 X 触发」，而他去「定时任务」里找不到 X。
 */
import { automationRefOfSessionId } from '../automation/dispatch.js';
import type { AutomationStore } from '@topos/plugin-automation/node';
import { automationStoreFor } from '../automation/wiring.js';
import type { ToposHost } from '../host.js';
import { firstUserTextOf, isDerivedSessionId, listAllSessionEntries } from '../session-logs.js';

/** 清单上的一条定时任务。 */
export interface DiagnosticsTaskTarget {
  readonly taskId: string;
  /** 用户给它起的名字。解析不了时退回标识——那是这份文档唯一还说得出的东西。 */
  readonly name: string;
  readonly enabled: boolean;
  /**
   * 留下过**几条运行记录**。走 `countRuns`，不为一个数把记录全解析一遍。
   *
   * **它不是"跑过几次"**：一次成功的触发在盘上留两条以上——派发前 `claimRun` 一条
   * `claimed`，落地后 `appendRun` 一条 `succeeded`/`failed`（`automation/outcome.ts`
   * 亲口写着"同一个窗口上先后两条正是它该有的样子"），错过的窗口每个再加一条
   * `skipped`。字段名与措辞都必须说"记录"，说成"次数"就是一句会被用户当场戳穿的假话
   * （跑成功一次显示成 2 次，而包里只有 1 段对话）。
   *
   * **数不出来时缺席，不拿 0 顶上。** 0 在界面上不是"偏小"，是"没有"——而
   * `lastSeq` 真会抛的那条路是运行记录分片**中段**损坏，也就是**最该被导出的那条
   * 任务**会显示成「尚无运行记录」，用户据此判断它没什么可带的而不勾它。
   */
  readonly runCount?: number;
  /** 这份文档为什么读不出来。读得出来就缺席。 */
  readonly unreadable?: string;
}

/** 清单上的一条对话。 */
export interface DiagnosticsSessionTarget {
  readonly sessionId: string;
  readonly workspaceId: string;
  /** 它是什么时候开的。存储后端答不出写入时刻时缺席，**不拿 0 顶上**。 */
  readonly createdAt?: number;
  /** 第一句用户消息的头一截。读不到就缺席，**不编一个「未命名会话」**。 */
  readonly title?: string;
  /** 由这条定时任务触发出来的。手工开的对话缺席。 */
  readonly automationTaskId?: string;
}

export interface DiagnosticsTargets {
  readonly tasks: readonly DiagnosticsTaskTarget[];
  readonly sessions: readonly DiagnosticsSessionTarget[];
  /**
   * 这一趟根本打不开的工作区。
   *
   * **非空即这张清单是不完整的**，而消费者必须说得出这件事：它们底下有几条会话
   * 在这种情形下无从知道，不是"零条"。
   */
  readonly unreadableWorkspaces: readonly string[];
}

/** 一条错说人话。原样塞进去常常序列化成空对象（`Error` 的字段不可枚举）。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 这条任务留下过几条运行记录，**数不出来即缺席**（`{}`，那一格因此整个不在）。
 *
 * 一条数不出来不拖垮其余——但也**绝不退回 0**：0 会被界面渲染成「尚无运行记录」，
 * 那是一句肯定的假话，而不是"没取到"。理由完整写在 {@link DiagnosticsTaskTarget.runCount}。
 */
async function runCountOf(store: AutomationStore, taskId: string): Promise<{ runCount?: number }> {
  try {
    return { runCount: await store.countRuns(taskId) };
  } catch {
    return {};
  }
}

async function taskTargetsOf(store: AutomationStore): Promise<readonly DiagnosticsTaskTarget[]> {
  const scan = await store.scanTasks();
  const rows: DiagnosticsTaskTarget[] = [];
  for (const task of scan.tasks) {
    rows.push({
      taskId: task.taskId,
      name: task.name,
      enabled: task.enabled,
      ...(await runCountOf(store, task.taskId)),
    });
  }
  for (const failure of scan.failures) {
    rows.push({
      taskId: failure.taskId,
      // 名字在这份文档里读不出来，标识是它还说得出的唯一一样东西。
      name: failure.taskId,
      // **不假装它是启用的**：这份文档读不出来，"它会不会跑"同样读不出来。
      enabled: false,
      ...(await runCountOf(store, failure.taskId)),
      unreadable: messageOf(failure.error),
    });
  }
  return rows.sort((left, right) => left.name.localeCompare(right.name, 'zh-Hans'));
}

/**
 * 最近开的排最前，**答不出时刻的排最后**。
 *
 * 把缺席当成 0 会让它们钉在时间轴的开头，于是一批"不知道什么时候"的会话挤在最上面，
 * 而用户以为那是最早的几条。落到末尾至少是句真话：它们排不进这个顺序。
 */
function byRecency(left: DiagnosticsSessionTarget, right: DiagnosticsSessionTarget): number {
  if (left.createdAt === right.createdAt) {
    return left.sessionId.localeCompare(right.sessionId);
  }
  if (left.createdAt === undefined) {
    return 1;
  }
  if (right.createdAt === undefined) {
    return -1;
  }
  return right.createdAt - left.createdAt;
}

async function sessionTargetsOf(
  host: ToposHost,
  knownTaskIds: ReadonlySet<string>,
): Promise<{
  readonly sessions: readonly DiagnosticsSessionTarget[];
  readonly unreadableWorkspaces: readonly string[];
}> {
  const sessions: DiagnosticsSessionTarget[] = [];
  const unreadableWorkspaces: string[] = [];
  for (const group of await listAllSessionEntries(host)) {
    if (group.unreadable) {
      unreadableWorkspaces.push(group.workspaceId);
      continue;
    }
    for (const entry of group.entries) {
      // 派生日志跟着父会话一起走（`childLogsOf`），不在这里各占一行。
      if (isDerivedSessionId(entry.sessionId)) {
        continue;
      }
      const ref = automationRefOfSessionId(entry.sessionId);
      const title = await firstUserTextOf(host, group.workspaceId, entry.sessionId);
      sessions.push({
        sessionId: entry.sessionId,
        workspaceId: group.workspaceId,
        ...(entry.createdAt === undefined ? {} : { createdAt: entry.createdAt }),
        ...(title === undefined ? {} : { title }),
        ...(ref !== undefined && knownTaskIds.has(ref.taskId)
          ? { automationTaskId: ref.taskId }
          : {}),
      });
    }
  }
  return { sessions: sessions.sort(byRecency), unreadableWorkspaces };
}

/** 凑齐这张清单。**不读任何一份完整日志**（理由见文件头）。 */
export async function collectDiagnosticsTargets(host: ToposHost): Promise<DiagnosticsTargets> {
  const tasks = await taskTargetsOf(automationStoreFor(host));
  const known = new Set(tasks.map((one) => one.taskId));
  const { sessions, unreadableWorkspaces } = await sessionTargetsOf(host, known);
  return { tasks, sessions, unreadableWorkspaces };
}
