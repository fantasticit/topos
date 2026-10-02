import {
  backgroundServiceContribution,
  type PluginBackgroundServiceContext,
} from '@topos/plugin-node-api';

import { createAutomationDispatch } from './dispatch.js';
import {
  automationStoreFor,
  provideAutomationDispatch,
  provideAutomationManualRun,
} from './host-state.js';
import { createManualRun } from './manual-run.js';
import {
  AUTOMATION_SCHEDULE_TICK_MS,
  startScheduleLoop,
  type ScheduleLoopController,
  type ScheduleTimerSeam,
} from './loop.js';
import { startRunOutcomeWatcher } from './outcome.js';
import { schedulerProgressPath, startSchedulerProgress } from './scheduler-progress.js';

export interface AutomationBackgroundServiceOptions {
  readonly now?: (() => number) | undefined;
  readonly tickIntervalMs?: number | undefined;
  readonly schedule?: ScheduleTimerSeam | undefined;
}

function requiredContext(context: PluginBackgroundServiceContext) {
  if (
    context.runtime === undefined ||
    context.userId === undefined ||
    context.agent === undefined
  ) {
    throw new Error(
      '定时任务后台服务缺少运行能力、用户身份或 Agent 端口，因此不会启动。' +
        '请检查当前宿主是否提供完整的插件后台服务上下文。',
    );
  }
  return {
    runtime: context.runtime,
    userId: context.userId,
    agent: context.agent,
  };
}

/**
 * Automation 的进程级运行时。
 *
 * 派发、结局订阅、手动运行、调度循环与调度健康记录都由同一份后台贡献拥有；Host 只按
 * 插件启用状态启停句柄，不再装配任何 Automation 运行对象。
 */
export function createAutomationBackgroundService(
  options: AutomationBackgroundServiceOptions = {},
) {
  return backgroundServiceContribution(async (context) => {
    const runtime = requiredContext(context);
    const owner = { process: runtime.runtime, userId: runtime.userId };
    const store = automationStoreFor(owner);
    const now = options.now ?? Date.now;
    const outcomes = startRunOutcomeWatcher({
      subscribe: runtime.agent.subscribe,
      store,
      onError: (error: unknown) => {
        process.stderr.write(`[topos-plugin-automation] 定时任务结局落盘失败：${String(error)}\n`);
      },
    });
    const dispatch = createAutomationDispatch(runtime, outcomes);
    const revokeDispatch = provideAutomationDispatch(owner, dispatch);
    const revokeManualRun = provideAutomationManualRun(
      owner,
      createManualRun({ store, dispatch, now }),
    );
    const tickIntervalMs = options.tickIntervalMs ?? AUTOMATION_SCHEDULE_TICK_MS;
    const progress = startSchedulerProgress({
      path: schedulerProgressPath(context.home, runtime.userId),
      intervalMs: tickIntervalMs,
      now,
      onError: (error: unknown) => {
        process.stderr.write(
          `[topos-plugin-automation] 定时任务调度状态落盘失败：${String(error)}\n`,
        );
      },
    });
    let loop: ScheduleLoopController;
    try {
      loop = startScheduleLoop({
        store,
        now,
        dispatch,
        tickIntervalMs,
        ...(options.schedule === undefined ? {} : { schedule: options.schedule }),
        onRoundComplete: progress.markRoundComplete,
        onError: (error: unknown) => {
          process.stderr.write(`[topos-plugin-automation] 定时任务调度出错：${String(error)}\n`);
        },
      });
    } catch (error: unknown) {
      progress.close();
      revokeManualRun();
      revokeDispatch();
      outcomes.stop();
      throw error;
    }
    let closed = false;
    return {
      async close() {
        if (closed) {
          return;
        }
        closed = true;
        loop.stop();
        await loop.quiesce();
        progress.close();
        revokeManualRun();
        revokeDispatch();
        outcomes.stop();
      },
    };
  });
}

export const automationBackgroundService = createAutomationBackgroundService();
