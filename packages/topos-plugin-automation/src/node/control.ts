import { CONFIGURATION_METHODS, configurationControl } from './configuration-control.js';
import { WEBHOOK_METHODS, reconfigureWebhook, webhookControl } from './webhook/control.js';
import { FAILURE_NOTICE_METHODS, failureNoticeControl } from './failure-notices.js';
import { cancelScriptRuns, readScriptRun } from './script-runner.js';
import { automationRunTarget } from './run-target.js';
import {
  AutomationError,
  deriveMissedRuns,
  evaluateSchedule,
  type AutomationErrorCode,
  type AutomationMissedRuns,
  type AutomationRunRecord,
  type AutomationTask,
  type ScheduleDecision,
} from '@topos/plugin-automation';
import {
  resolveSchedulerStatus,
  type AutomationDowntime,
  type AutomationDowntimeProbe,
  type AutomationSchedulerProbe,
  type AutomationSchedulerStatus,
  type AutomationStore,
} from '@topos/plugin-automation/node';

import {
  automationDowntimeFor,
  automationManualRunFor,
  automationSchedulerProbeFor,
  automationStoreFor,
  reportSchedulerProbeFailure,
} from './host-state.js';
import { ControlError as HostError } from '@topos/core/plugin-control';
import type { AutomationOwner } from './host-context.js';
import { asRecord, requiredString } from '@topos/core/plugin-control';
import { collectDiagnosticsTargets } from './diagnostics/targets.js';
import { createDiagnostics } from './diagnostics/export.js';
import { selectionOf } from './diagnostics/selection.js';
import type { DiagnosticsContext } from './diagnostics/context.js';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

/** 任务调度控制器拥有的方法；配置、执行状态和诊断由各自控制器处理。 */
export const AUTOMATION_TASK_METHODS = [
  'automation.list',
  'automation.read',
  'automation.save',
  'automation.delete',
  'automation.runs',
  'automation.run',
] as const;
export const AUTOMATION_METHODS = [
  ...CONFIGURATION_METHODS,
  ...WEBHOOK_METHODS,
  ...FAILURE_NOTICE_METHODS,
  'automation.execution.read',
  'automation.execution.cancel',
  ...AUTOMATION_TASK_METHODS,
  'automation.diagnostics.targets',
  'automation.diagnostics.export',
  'automation.diagnostics.reveal-export',
] as const;

export type AutomationNextRun =
  | { readonly state: 'scheduled'; readonly atEpochMs: number }
  | { readonly state: 'disabled' }
  | { readonly state: 'exhausted' };

export interface AutomationTaskRow {
  readonly task: AutomationTask;
  readonly nextRun: AutomationNextRun;

  readonly missedRuns?: AutomationMissedRuns;
}

export interface AutomationRpcContext {
  readonly store: AutomationStore;

  readonly now: () => number;

  readonly scheduler?: AutomationSchedulerProbe | undefined;

  readonly downtime?: AutomationDowntimeProbe | undefined;

  readonly onError?: ((error: unknown) => void) | undefined;
  readonly manualRun?: ((taskId: string) => Promise<string>) | undefined;
}

const REPORT_TO_STDERR = (error: unknown): void => {
  process.stderr.write(`[topos-host] 读取应用上次运行到什么时候失败：${String(error)}\n`);
};

interface WithScheduler {
  readonly scheduler: AutomationSchedulerStatus;
}

export type AutomationResultBody =
  | { readonly tasks: readonly AutomationTaskRow[] }
  | { readonly task: AutomationTaskRow }
  | { readonly taskId: string; readonly deleted: boolean }
  | { readonly taskId: string; readonly runs: readonly AutomationRunRecord[] }
  | { readonly taskId: string; readonly submitted: true; readonly windowKey: string };

export type AutomationResult = WithScheduler & AutomationResultBody;

function decisionOf(task: AutomationTask, now: number): ScheduleDecision {
  try {
    return evaluateSchedule(
      task,
      { lastEvaluatedEpochMs: null },
      {
        epochMs: now,
        timeZone: task.timeZone,
      },
    );
  } catch (cause) {
    throw new HostError(
      'AUTOMATION_TASK_UNSCHEDULABLE',
      `定时任务「${task.taskId}」的触发设置无法解析，因此无法推算它的下次执行时间。` +
        '该任务的触发方式或生效区间可能已被外部修改。' +
        '请打开该任务重新设置触发方式后保存；若不再需要它，请将其删除。',
      { cause, rpcCode: -32602 },
    );
  }
}

function rowOf(task: AutomationTask, now: number): AutomationTaskRow {
  if (!task.enabled) {
    // 停用的任务不进调度层：它没有"下一次"，而算一个出来就是摆给用户看的一句假话。
    return { task, nextRun: { state: 'disabled' } };
  }
  const next = decisionOf(task, now).next;
  return {
    task,
    nextRun:
      next === null ? { state: 'exhausted' } : { state: 'scheduled', atEpochMs: next.startEpochMs },
  };
}

function notFound(id: string): HostError {
  return new HostError(
    'AUTOMATION_TASK_NOT_FOUND',
    `未找到名为「${id}」的定时任务，无法打开：它可能已被删除，或它的配置文件已被移走。` +
      '请返回「定时任务」列表刷新后重新选择。',
    { rpcCode: -32602 },
  );
}

function readDowntime(
  probe: AutomationDowntimeProbe | undefined,
  report: (error: unknown) => void,
): AutomationDowntime | undefined {
  if (probe === undefined) {
    return undefined;
  }
  try {
    return probe();
  } catch (error: unknown) {
    report(error);
    return undefined;
  }
}

async function listRows(ctx: AutomationRpcContext): Promise<readonly AutomationTaskRow[]> {
  const now = ctx.now();
  const downtime = readDowntime(ctx.downtime, ctx.onError ?? REPORT_TO_STDERR);
  const rows: AutomationTaskRow[] = [];
  for (const task of await ctx.store.listTasks()) {
    const row = rowOf(task, now);
    const missed =
      downtime === undefined
        ? undefined
        : await deriveMissedRuns({
            task,
            lastAliveEpochMs: downtime.lastAliveEpochMs,
            nowEpochMs: now,
            runs: ctx.store,
          });
    rows.push(missed === undefined ? row : { ...row, missedRuns: missed });
  }
  return rows;
}

async function readRow(ctx: AutomationRpcContext, id: string): Promise<AutomationTaskRow> {
  const task = await ctx.store.readTask(id);
  if (task === null) {
    throw notFound(id);
  }
  return rowOf(task, ctx.now());
}

async function saveRow(
  ctx: AutomationRpcContext,
  params: Record<string, unknown>,
): Promise<AutomationTaskRow> {
  const draft = asRecord(params.task, 'task') as unknown as AutomationTask;
  return rowOf(await ctx.store.writeTask(draft), ctx.now());
}

const HANDLERS: Record<
  string,
  (
    ctx: AutomationRpcContext,
    params: Record<string, unknown>,
    scheduler: AutomationSchedulerStatus,
  ) => Promise<AutomationResultBody>
> = {
  'automation.list': async (ctx) => ({ tasks: await listRows(ctx) }),
  'automation.read': async (ctx, params) => ({
    task: await readRow(ctx, requiredString(params, 'taskId')),
  }),
  'automation.save': async (ctx, params) => ({ task: await saveRow(ctx, params) }),
  'automation.delete': async (ctx, params) => {
    const taskId = requiredString(params, 'taskId');
    // 删一条本来就不存在的**不是错**：与用户自己把那个文件删掉是同一件事，
    // 而两个客户端同时点删除时，后一个不该看到一条红色的失败。
    return { taskId, deleted: await ctx.store.deleteTask(taskId) };
  },

  'automation.runs': async (ctx, params) => {
    const taskId = requiredString(params, 'taskId');
    return { taskId, runs: await ctx.store.listRuns(taskId) };
  },
  'automation.run': async (ctx, params, scheduler) => {
    const taskId = requiredString(params, 'taskId');
    if (ctx.manualRun === undefined || scheduler.state !== 'running') {
      throw new HostError(
        'AUTOMATION_MANUAL_RUN_UNAVAILABLE',
        '后台服务暂时无法手动运行定时任务，请稍后重试。',
      );
    }
    const windowKey = await ctx.manualRun(taskId);
    return { taskId, submitted: true, windowKey };
  },
};

const HOST_FAULT = -32000;

export const AUTOMATION_RPC_CODE_OF: Readonly<Record<AutomationErrorCode, number>> = {
  AUTOMATION_TASK_INVALID: -32602,

  AUTOMATION_TASK_CORRUPT: HOST_FAULT,
  AUTOMATION_RUN_CORRUPT: HOST_FAULT,
};

function asHostError(error: unknown): never {
  if (error instanceof AutomationError) {
    throw new HostError(error.code, error.message, {
      cause: error,
      rpcCode: AUTOMATION_RPC_CODE_OF[error.code],
    });
  }
  throw error;
}

export async function runAutomation(
  ctx: AutomationRpcContext,
  method: string,
  params: Record<string, unknown>,
): Promise<AutomationResult> {
  const run = HANDLERS[method];
  if (run === undefined) {
    throw new HostError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
  }
  const scheduler = await resolveSchedulerStatus(
    ctx.scheduler,
    ctx.onError ?? reportSchedulerProbeFailure,
  );
  try {
    return { scheduler, ...(await run(ctx, params, scheduler)) };
  } catch (error: unknown) {
    return asHostError(error);
  }
}

export function handleAutomation(
  host: AutomationOwner,
  method: string,
  params: Record<string, unknown>,
): Promise<AutomationResult> {
  const probe = automationSchedulerProbeFor(host);
  const downtime = automationDowntimeFor(host);
  const manualRun = automationManualRunFor(host);
  return runAutomation(
    {
      store: automationStoreFor(host),
      now: Date.now,
      ...(probe === undefined ? {} : { scheduler: probe }),
      ...(downtime === undefined ? {} : { downtime }),
      ...(manualRun === undefined ? {} : { manualRun }),
    },
    method,
    params,
  );
}

function ownerOf(context: PluginControlContext): AutomationOwner {
  if (context.runtime === undefined || context.userId === undefined) {
    throw new HostError(
      'AUTOMATION_RUNTIME_UNAVAILABLE',
      '当前宿主没有提供定时任务所需的运行时能力，请稍后重试。',
    );
  }
  return { process: context.runtime, userId: context.userId };
}

function diagnosticsHostOf(context: PluginControlContext): DiagnosticsContext {
  if (
    context.runtime === undefined ||
    context.userId === undefined ||
    context.diagnostics === undefined ||
    context.pid === undefined
  ) {
    throw new HostError(
      'AUTOMATION_DIAGNOSTICS_UNAVAILABLE',
      '当前宿主没有提供诊断信息访问能力，无法完成该操作。请在桌面应用中重试。',
    );
  }
  return {
    process: context.runtime,
    userId: context.userId,
    pid: context.pid,
    diagnostics: context.diagnostics,
  };
}

async function handleAutomationControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (CONFIGURATION_METHODS.includes(method as (typeof CONFIGURATION_METHODS)[number])) {
    return configurationControl(context, method, params);
  }
  if (WEBHOOK_METHODS.includes(method as (typeof WEBHOOK_METHODS)[number])) {
    return webhookControl(context, ownerOf(context), method, params);
  }
  if (FAILURE_NOTICE_METHODS.includes(method as (typeof FAILURE_NOTICE_METHODS)[number])) {
    return failureNoticeControl(context, automationStoreFor(ownerOf(context)), method, params);
  }
  if (method === 'automation.execution.read') {
    return readScriptRun(context, requiredString(params, 'windowKey'));
  }
  if (method === 'automation.execution.cancel') {
    const owner = ownerOf(context);
    await cancelScriptRuns(
      { runtime: owner.process, userId: owner.userId },
      requiredString(params, 'taskId'),
    );
    return { requested: true };
  }
  if (
    method === 'automation.delete' ||
    (method === 'automation.save' && asRecord(params.task, 'task').enabled === false)
  ) {
    const owner = ownerOf(context);
    const taskId =
      method === 'automation.delete'
        ? requiredString(params, 'taskId')
        : requiredString(asRecord(params.task, 'task'), 'taskId');
    await cancelScriptRuns({ runtime: owner.process, userId: owner.userId }, taskId);
  }
  if (method === 'automation.diagnostics.targets') {
    return collectDiagnosticsTargets(diagnosticsHostOf(context));
  }
  if (method === 'automation.diagnostics.export') {
    return createDiagnostics(diagnosticsHostOf(context)).export(selectionOf(params));
  }
  if (method === 'automation.diagnostics.reveal-export') {
    return createDiagnostics(diagnosticsHostOf(context)).reveal();
  }
  const result = await handleAutomation(ownerOf(context), method, params);
  if (method === 'automation.save' || method === 'automation.delete') {
    // 任务的触发方式变了，Webhook 监听要跟上（有 Webhook 任务才占端口）。
    await reconfigureWebhook(ownerOf(context));
  }
  if ('runs' in result) {
    return {
      ...result,
      runs: await Promise.all(
        result.runs.map(async (run) => ({
          ...run,
          target: await automationRunTarget(context.sessions, run),
        })),
      ),
    };
  }
  return result;
}

export const automationControl = controlContribution(AUTOMATION_METHODS, handleAutomationControl);
