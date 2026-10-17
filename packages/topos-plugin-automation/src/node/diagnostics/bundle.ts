import { type AutomationRunRecord } from '../../index.js';
import {
  automationTimeZone,
  resolveSchedulerStatus,
  type AutomationRawTask,
  type AutomationStore,
} from '../index.js';

import { automationRefOfSessionId, automationSessionIdOfRun } from '../dispatch.js';
import {
  automationSchedulerProbeFor,
  automationStoreFor,
  reportSchedulerProbeFailure,
} from '../host-state.js';

import type { DiagnosticsContext as ToposHost } from './context.js';

import { type ExportedSession, type SessionRef } from './context.js';
import { toolFailuresOf, type ExportedToolFailure } from './tool-failures.js';

export const DIAGNOSTICS_BUNDLE_VERSION = 3;

export const DIAGNOSTICS_BUNDLE_KIND = 'topos.diagnostics';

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

export interface ExportedRuns {
  readonly taskId: string;
  readonly records: readonly AutomationRunRecord[];
  readonly note?: string;
}

export interface ExportedTask {
  readonly taskId: string;
  readonly path: string;
  readonly raw?: string;
  readonly parseError?: string;
  readonly savedAtEpochMs?: number;
}

export interface ExportedSelection {
  readonly all: boolean;
  readonly taskIds: readonly string[];
  readonly sessionIds: readonly string[];

  readonly missingTaskIds: readonly string[];
}

export interface DiagnosticsBundle {
  readonly kind: string;
  readonly version: number;
  readonly exportedAt: number;
  readonly selection: ExportedSelection;
  readonly environment: BundleEnvironment;

  readonly doctor: unknown;

  readonly scheduler: unknown;

  readonly heartbeat: unknown;

  readonly unreadableWorkspaces: readonly string[];
  readonly tasks: readonly ExportedTask[];
  readonly runs: readonly ExportedRuns[];
  readonly sessions: readonly ExportedSession[];

  readonly toolFailures: readonly ExportedToolFailure[];
}

export interface BundleTally {
  readonly bundle: DiagnosticsBundle;
  readonly runCount: number;
  readonly sessionCount: number;
}

function exportedTaskOf(row: AutomationRawTask): ExportedTask {
  const { key, ...rest } = row;
  return { ...rest, path: key };
}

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

async function runsOf(
  store: Pick<AutomationStore, 'listRuns'>,
  taskIds: readonly string[],
): Promise<{ readonly rows: readonly ExportedRuns[]; readonly total: number }> {
  const rows: ExportedRuns[] = [];
  let total = 0;
  for (const taskId of taskIds) {
    const records = await tolerate(`任务「${taskId}」的运行记录`, () => store.listRuns(taskId));

    if ('note' in records) {
      rows.push({ taskId, records: [], note: records.note });
      continue;
    }
    total += records.length;
    rows.push({ taskId, records });
  }
  return { rows, total };
}

function sessionRefOfRun(record: AutomationRunRecord): SessionRef | undefined {
  const sessionId = automationSessionIdOfRun(record.taskId, record.windowKey);
  if (sessionId === undefined) {
    return undefined;
  }
  return {
    sessionId,
    // 快照里那个工作区只是**推测**；盘上找得到时以盘上为准（`collectSessions`）。
    workspaceId: record.task.workspaceId ?? '',
    metadata: { automationTaskId: record.taskId },
    // **有一条真实记录背书**，包里才说得出「这次触发留下了运行记录」。
    viaRunRecord: true,
  };
}

function exportedSessionOf(
  session: Awaited<ReturnType<ToposHost['diagnostics']['collectSessions']>>[number],
): ExportedSession {
  const { metadata, ...rest } = session;
  const taskId = metadata?.automationTaskId;
  return (
    typeof taskId === 'string' ? { ...rest, automationTaskId: taskId } : rest
  ) as ExportedSession;
}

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
  const index = await host.diagnostics.indexSessions();
  const knownTaskIds = new Set(rawTasks.map((row) => row.taskId));
  const collected = await host.diagnostics.collectSessions(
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
  const sessions = collected.map(exportedSessionOf);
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
      doctor: await tolerate('环境自检', () => host.diagnostics.doctor()),
      scheduler: await tolerate('后台服务状态', () => schedulerFactOf(host)),
      heartbeat: await tolerate('后台服务心跳', async () => host.diagnostics.heartbeat(at)),
      unreadableWorkspaces: index.unreadableWorkspaces,
      tasks: pickedTasks.map(exportedTaskOf),
      runs: runs.rows,
      sessions,
      toolFailures: toolFailuresOf(sessions),
    },
    runCount: runs.total,

    sessionCount: sessions.filter((one) => one.note === undefined).length,
  };
}

interface SessionLookup {
  readonly homeOf: ReadonlyMap<string, string>;
  readonly derivedIds: ReadonlySet<string>;
}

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

  const wanted = new Set(pickedTaskIds);
  const fromDisk = everySession(index, knownTaskIds).filter(
    (ref) =>
      typeof ref.metadata?.automationTaskId === 'string' &&
      wanted.has(ref.metadata.automationTaskId),
  );
  return dedupe([...picked, ...fromRuns, ...fromDisk]);
}

function everySession(index: SessionLookup, knownTaskIds: ReadonlySet<string>): SessionRef[] {
  return [...index.homeOf.keys()]
    .filter((sessionId) => !index.derivedIds.has(sessionId))
    .map((sessionId) => refOf(sessionId, index, knownTaskIds));
}

function refOf(
  sessionId: string,
  index: SessionLookup,
  knownTaskIds: ReadonlySet<string>,
): SessionRef {
  const taskId = automationRefOfSessionId(sessionId)?.taskId;
  return {
    sessionId,
    workspaceId: index.homeOf.get(sessionId) ?? '',
    ...(taskId !== undefined && knownTaskIds.has(taskId)
      ? { metadata: { automationTaskId: taskId } }
      : {}),
  };
}
