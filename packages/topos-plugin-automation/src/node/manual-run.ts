import { randomUUID } from 'node:crypto';

import { ControlError } from '@topos/core/plugin-control';
import type { AutomationRunRecord, AutomationTask, ScheduleWindow } from '@topos/plugin-automation';

import type { ScheduleDispatch } from './loop.js';

export interface ManualRunStore {
  readTask(taskId: string): Promise<AutomationTask | null>;
  claimRun(input: {
    task: AutomationTask;
    windowKey: string;
    status: 'claimed';
    detail: string;
  }): Promise<AutomationRunRecord | null>;
  appendRun(input: {
    task: AutomationTask;
    windowKey: string;
    status: 'failed';
    detail: string;
  }): Promise<AutomationRunRecord>;
}

export interface ManualRunOptions {
  readonly store: ManualRunStore;
  readonly dispatch: ScheduleDispatch;
  readonly now: () => number;
  readonly enabled?: (() => boolean | Promise<boolean>) | undefined;
  /** 触发来源：手动运行或 Webhook 调用。两者键空间分开，运行记录据前缀标出来源。 */
  readonly source?: 'manual' | 'webhook' | undefined;
}

/** 手动触发使用独立键空间；同一毫秒内的两次主动操作也是两次运行。 */
export function manualWindowOf(
  taskId: string,
  now: number,
  source: 'manual' | 'webhook' = 'manual',
): ScheduleWindow {
  return {
    startEpochMs: now,
    idempotencyKey: `${source}:${encodeURIComponent(taskId)}:${now}:${randomUUID()}`,
  };
}

export function manualRefOfKey(
  key: string,
): { taskId: string; startEpochMs: number; token: string } | undefined {
  const match = /^(?:manual|webhook):([^:]+):(\d+):([0-9a-f-]{36})$/u.exec(key);
  if (match === null) {
    return undefined;
  }
  try {
    return {
      taskId: decodeURIComponent(match[1]!),
      startEpochMs: Number(match[2]),
      token: match[3]!,
    };
  } catch {
    return undefined;
  }
}

/** 返回时只代表执行已交给运行时；最终结果由结局监听器追加到运行记录。 */
export function createManualRun(options: ManualRunOptions): (taskId: string) => Promise<string> {
  const pending = new Set<string>();
  return async (taskId) => {
    if (pending.has(taskId)) {
      throw new ControlError('AUTOMATION_MANUAL_RUN_BUSY', '该任务正在提交，请稍后重试。');
    }
    pending.add(taskId);
    try {
      if (options.enabled !== undefined && !(await options.enabled())) {
        throw new ControlError(
          'AUTOMATION_CAPABILITY_DISABLED',
          '定时任务功能已停用，请先在插件页启用。',
        );
      }
      const task = await options.store.readTask(taskId);
      if (task === null) {
        throw new ControlError('AUTOMATION_TASK_NOT_FOUND', '该定时任务已不存在，请刷新列表。');
      }
      if (!task.enabled) {
        throw new ControlError('AUTOMATION_TASK_DISABLED', '该定时任务已停用，请先启用后再运行。');
      }
      const source = options.source ?? 'manual';
      const window = manualWindowOf(taskId, options.now(), source);
      const claimed = await options.store.claimRun({
        task,
        windowKey: window.idempotencyKey,
        status: 'claimed',
        // Webhook 来源由运行记录按键前缀标出（T221），明细不再重复同一句。
        detail: source === 'webhook' ? '' : '已手动触发，本次执行已提交。',
      });
      if (claimed === null) {
        throw new ControlError(
          'AUTOMATION_MANUAL_RUN_DUPLICATE',
          '本次操作已提交，请查看运行记录。',
        );
      }
      try {
        await options.dispatch(task, window);
      } catch (error) {
        await options.store.appendRun({
          task,
          windowKey: window.idempotencyKey,
          status: 'failed',
          detail: `本次执行未能启动：${error instanceof Error ? error.message : String(error)}`,
        });
        throw error;
      }
      return window.idempotencyKey;
    } finally {
      pending.delete(taskId);
    }
  };
}
