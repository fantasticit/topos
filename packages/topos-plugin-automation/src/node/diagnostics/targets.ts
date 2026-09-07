import { automationRefOfSessionId } from '../dispatch.js';
import type { AutomationStore } from '../index.js';
import { automationStoreFor } from '../host-state.js';
import type { DiagnosticsContext as ToposHost } from './context.js';

export interface DiagnosticsTaskTarget {
  readonly taskId: string;

  readonly name: string;
  readonly enabled: boolean;

  readonly runCount?: number;

  readonly unreadable?: string;
}

export interface DiagnosticsSessionTarget {
  readonly sessionId: string;
  readonly workspaceId: string;

  readonly createdAt?: number;

  readonly title?: string;

  readonly automationTaskId?: string;
}

export interface DiagnosticsTargets {
  readonly tasks: readonly DiagnosticsTaskTarget[];
  readonly sessions: readonly DiagnosticsSessionTarget[];

  readonly unreadableWorkspaces: readonly string[];
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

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
  for (const group of await host.platform.diagnostics.listEntries()) {
    if (group.unreadable) {
      unreadableWorkspaces.push(group.workspaceId);
      continue;
    }
    for (const entry of group.entries) {
      // 派生日志跟着父会话一起走（`childLogsOf`），不在这里各占一行。
      if (entry.derived) {
        continue;
      }
      const ref = automationRefOfSessionId(entry.sessionId);
      const title = await host.platform.diagnostics.firstText(group.workspaceId, entry.sessionId);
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

export async function collectDiagnosticsTargets(host: ToposHost): Promise<DiagnosticsTargets> {
  const tasks = await taskTargetsOf(automationStoreFor(host));
  const known = new Set(tasks.map((one) => one.taskId));
  const { sessions, unreadableWorkspaces } = await sessionTargetsOf(host, known);
  return { tasks, sessions, unreadableWorkspaces };
}
