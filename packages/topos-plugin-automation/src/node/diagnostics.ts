import type {
  PluginDiagnosticArchive,
  PluginDiagnosticArchiveRequest,
  PluginDiagnosticResource,
  PluginDiagnosticSessionRef,
  PluginProcessContext,
} from '@topos/core';
import type { AutomationRunRecord } from '../types.js';
import { windowStartOfKey } from '../schedule.js';
import { automationRefOfSessionId, automationSessionIdOf } from './dispatch.js';
import { automationStoreFor, resolveSchedulerStatus } from './wiring.js';
import { automationSchedulerStatusOf } from './health.js';
import type { AutomationHostFacts } from './control.js';

function storeOf(context: PluginProcessContext) {
  const facts = context.adapters.host as AutomationHostFacts | undefined;
  if (facts === undefined) {
    throw new Error('诊断归档缺少用户作用域 Adapter。');
  }
  return automationStoreFor(context.process, facts.userId);
}

function refsOf(
  taskId: string,
  sessions: readonly PluginDiagnosticSessionRef[],
): readonly PluginDiagnosticSessionRef[] {
  return sessions.filter(
    (session) => automationRefOfSessionId(session.sessionId)?.taskId === taskId,
  );
}

function noteOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function schedulerOf(context: PluginProcessContext): Promise<unknown> {
  const read = (context.adapters.host as AutomationHostFacts | undefined)?.daemonHealth;
  const probeErrors: string[] = [];
  const status = await resolveSchedulerStatus(
    read === undefined ? undefined : () => automationSchedulerStatusOf(read()),
    (error) => probeErrors.push(noteOf(error)),
  );
  return probeErrors.length === 0 ? status : { ...status, probeErrors };
}

export async function automationDiagnosticTargets(
  context: PluginProcessContext,
  sessions: readonly PluginDiagnosticSessionRef[],
): Promise<readonly PluginDiagnosticResource[]> {
  const store = storeOf(context);
  const scan = await store.scanTasks();
  const rows: PluginDiagnosticResource[] = [];
  for (const task of scan.tasks) {
    let detail: string;
    try {
      detail = `${task.enabled ? '已启用' : '已停用'} · ${String(await store.countRuns(task.taskId))} 条运行记录`;
    } catch {
      detail = '运行记录未能读取';
    }
    rows.push({
      resourceId: task.taskId,
      label: task.name,
      detail,
      sessionRefs: refsOf(task.taskId, sessions),
    });
  }
  for (const failure of scan.failures) {
    rows.push({
      resourceId: failure.taskId,
      label: failure.taskId,
      detail: noteOf(failure.error),
      sessionRefs: refsOf(failure.taskId, sessions),
    });
  }
  return rows.sort((left, right) => left.label.localeCompare(right.label, 'zh-Hans'));
}

function refOfRun(record: AutomationRunRecord): PluginDiagnosticSessionRef | undefined {
  const start = windowStartOfKey(record.windowKey);
  return start === undefined
    ? undefined
    : {
        sessionId: automationSessionIdOf(record.taskId, start),
        workspaceId: record.task.workspaceId ?? '',
        viaRecord: true,
      };
}

export async function automationDiagnosticArchive(
  context: PluginProcessContext,
  request: PluginDiagnosticArchiveRequest,
): Promise<PluginDiagnosticArchive> {
  const store = storeOf(context);
  const rawTasks = await store.scanRawTasks();
  const selected = rawTasks.filter(
    (task) => request.resourceIds === undefined || request.resourceIds.includes(task.taskId),
  );
  const runs: { taskId: string; records: readonly AutomationRunRecord[]; note?: string }[] = [];
  const sessionRefs: PluginDiagnosticSessionRef[] = [];
  for (const task of selected) {
    // 运行记录与盘上索引取并集；记录损坏不能使已经存在的会话静默缺席。
    sessionRefs.push(...refsOf(task.taskId, request.sessions));
    try {
      const records = await store.listRuns(task.taskId);
      runs.push({ taskId: task.taskId, records });
      sessionRefs.push(
        ...records
          .map(refOfRun)
          .filter((ref): ref is PluginDiagnosticSessionRef => ref !== undefined),
      );
    } catch (error: unknown) {
      runs.push({ taskId: task.taskId, records: [], note: noteOf(error) });
    }
  }
  return {
    data: {
      tasks: selected.map(({ key, ...task }) => ({ ...task, path: key })),
      runs,
      scheduler: await schedulerOf(context),
    },
    resourceCount: selected.length,
    sessionRefs,
    missingResourceIds:
      request.resourceIds?.filter((id) => !rawTasks.some((task) => task.taskId === id)) ?? [],
  };
}
