import type { PluginControlContext } from '@topos/core';
import type { HealthVerdict } from '@topos/core/health';

import { AutomationError, type AutomationErrorCode } from '../errors.js';
import { deriveMissedRuns } from '../missed.js';
import { evaluateSchedule } from '../schedule.js';
import type { AutomationMissedRuns } from '../missed.js';
import type { AutomationRunRecord, AutomationTask } from '../types.js';
import {
  automationStoreFor,
  resolveSchedulerStatus,
  type AutomationSchedulerStatus,
} from './wiring.js';
import { automationSchedulerStatusOf } from './health.js';
import type { AutomationStore } from './store.js';

export const AUTOMATION_CONTROL_METHODS = ['list', 'read', 'save', 'delete', 'runs'] as const;

export interface AutomationHostFacts {
  readonly userId: string;
  readonly now?: (() => number) | undefined;
  readonly daemonHealth?: (() => HealthVerdict) | undefined;
  readonly previousAliveEpochMs?: number | undefined;
  readonly onError?: ((error: unknown) => void) | undefined;
}

export class AutomationControlError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly rpcCode: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'AutomationControlError';
  }
}

export interface AutomationTaskRow {
  readonly task: AutomationTask;
  readonly nextRun:
    | { readonly state: 'scheduled'; readonly atEpochMs: number }
    | { readonly state: 'disabled' }
    | { readonly state: 'exhausted' };
  readonly missedRuns?: AutomationMissedRuns | undefined;
}

type AutomationResultBody =
  | { readonly tasks: readonly AutomationTaskRow[] }
  | { readonly task: AutomationTaskRow }
  | { readonly taskId: string; readonly deleted: boolean }
  | { readonly taskId: string; readonly runs: readonly AutomationRunRecord[] };

export type AutomationControlResult = AutomationResultBody & {
  readonly scheduler: AutomationSchedulerStatus;
};

const RPC_CODE_OF: Readonly<Record<AutomationErrorCode, number>> = {
  AUTOMATION_TASK_INVALID: -32602,
  AUTOMATION_TASK_CORRUPT: -32000,
  AUTOMATION_RUN_CORRUPT: -32000,
};

function hostFactsOf(context: PluginControlContext): AutomationHostFacts {
  const value = context.adapters.host;
  if (typeof value !== 'object' || value === null || !('userId' in value)) {
    throw new AutomationControlError(
      'PLUGIN_ADAPTER_MISSING',
      '当前宿主没有提供插件运行所需的用户上下文。请重新启动后台服务；若问题仍存在，请查看运行环境检查结果。',
      -32000,
    );
  }
  return value as AutomationHostFacts;
}

function requiredString(params: Readonly<Record<string, unknown>>, key: string): string {
  const value = params[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AutomationControlError('INVALID_PARAMS', `${key} 必须是非空字符串。`, -32602);
  }
  return value;
}

function rowOf(task: AutomationTask, now: number): AutomationTaskRow {
  if (!task.enabled) {
    return { task, nextRun: { state: 'disabled' } };
  }
  const next = evaluateSchedule(
    task,
    { lastEvaluatedEpochMs: null },
    { epochMs: now, timeZone: task.timeZone },
  ).next;
  return {
    task,
    nextRun:
      next === null ? { state: 'exhausted' } : { state: 'scheduled', atEpochMs: next.startEpochMs },
  };
}

async function listRows(
  store: AutomationStore,
  facts: AutomationHostFacts,
): Promise<readonly AutomationTaskRow[]> {
  const now = (facts.now ?? Date.now)();
  const previousAliveEpochMs = facts.previousAliveEpochMs;
  const rows: AutomationTaskRow[] = [];
  for (const task of await store.listTasks()) {
    const row = rowOf(task, now);
    const missed =
      previousAliveEpochMs === undefined
        ? undefined
        : await deriveMissedRuns({
            task,
            lastAliveEpochMs: previousAliveEpochMs,
            nowEpochMs: now,
            runs: store,
          });
    rows.push(missed === undefined ? row : { ...row, missedRuns: missed });
  }
  return rows;
}

async function bodyOf(
  method: (typeof AUTOMATION_CONTROL_METHODS)[number],
  store: AutomationStore,
  facts: AutomationHostFacts,
  params: Readonly<Record<string, unknown>>,
): Promise<AutomationResultBody> {
  const now = facts.now ?? Date.now;
  if (method === 'list') {
    return { tasks: await listRows(store, facts) };
  }
  const taskId = method === 'save' ? undefined : requiredString(params, 'taskId');
  if (method === 'read') {
    const task = await store.readTask(taskId as string);
    if (task === null) {
      throw new AutomationControlError(
        'AUTOMATION_TASK_NOT_FOUND',
        '未找到指定的定时任务。请刷新列表后重新选择。',
        -32602,
      );
    }
    return { task: rowOf(task, now()) };
  }
  if (method === 'save') {
    const value = params.task;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new AutomationControlError('INVALID_PARAMS', 'task 必须是对象。', -32602);
    }
    return { task: rowOf(await store.writeTask(value as unknown as AutomationTask), now()) };
  }
  if (method === 'delete') {
    return { taskId: taskId as string, deleted: await store.deleteTask(taskId as string) };
  }
  return { taskId: taskId as string, runs: await store.listRuns(taskId as string) };
}

export async function runAutomationControl(
  context: PluginControlContext,
  method: (typeof AUTOMATION_CONTROL_METHODS)[number],
  params: Readonly<Record<string, unknown>>,
): Promise<AutomationControlResult> {
  const facts = hostFactsOf(context);
  const store = automationStoreFor(context.process, facts.userId);
  const readHealth = facts.daemonHealth;
  const scheduler = await resolveSchedulerStatus(
    readHealth === undefined ? undefined : () => automationSchedulerStatusOf(readHealth()),
    facts.onError,
  );
  try {
    return { scheduler, ...(await bodyOf(method, store, facts, params)) };
  } catch (error: unknown) {
    if (error instanceof AutomationError) {
      throw new AutomationControlError(error.code, error.message, RPC_CODE_OF[error.code], {
        cause: error,
      });
    }
    throw error;
  }
}
