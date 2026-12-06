import { cancelScriptRuns } from './script-runner.js';
import {
  backgroundServiceContribution,
  createBackgroundLifecycle,
  type PluginBackgroundServiceContext,
} from '@topos/plugin-node-api';
import { daemonHeartbeatPath, readHealth } from '@topos/core/health';

import { createAutomationDispatch } from './dispatch.js';
import {
  automationStoreFor,
  provideAutomationDispatch,
  provideAutomationDowntime,
  provideAutomationManualRun,
  provideAutomationScheduler,
} from './host-state.js';
import { createManualRun } from './manual-run.js';
import { startAutomationWebhook } from './webhook/service.js';
import {
  AUTOMATION_SCHEDULE_TICK_MS,
  startScheduleLoop,
  type ScheduleLoopController,
  type ScheduleTimerSeam,
} from './loop.js';
import { startRunOutcomeWatcher } from './outcome.js';
import { isAutomationProcessAlive } from './process-alive.js';
import {
  readSchedulerProgress,
  schedulerProgressPath,
  startSchedulerProgress,
} from './scheduler-progress.js';
import { automationSchedulerProbeFrom, captureAutomationDowntime } from './wiring.js';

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
    peers: context.peers,
    processTasks: context.processTasks,
    workspace: context.workspace,
    sessions: context.sessions,
  };
}

function reportAutomationError(message: string, error: unknown): void {
  process.stderr.write(`[topos-plugin-automation] ${message}：${String(error)}\n`);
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
    const progressPath = schedulerProgressPath(runtime.runtime.layout, runtime.userId);
    const rollback: Array<() => void> = [];
    try {
      const revokeDowntime = provideAutomationDowntime(
        owner,
        captureAutomationDowntime(context.home),
      );
      rollback.push(revokeDowntime);
      const revokeScheduler = provideAutomationScheduler(
        owner,
        automationSchedulerProbeFrom({
          readProcessHealth: () =>
            readHealth({
              path: daemonHeartbeatPath(context.home),
              nowEpochMs: now(),
              isProcessAlive: isAutomationProcessAlive,
            }),
          readSchedulerProgress: () => readSchedulerProgress(progressPath),
          now,
        }),
      );
      rollback.push(revokeScheduler);
      const outcomes = startRunOutcomeWatcher({
        subscribe: runtime.agent.subscribe,
        store,
        onError: (error) => reportAutomationError('定时任务结局落盘失败', error),
      });
      rollback.push(outcomes.stop);
      const dispatch = createAutomationDispatch(runtime, outcomes);
      const lifecycle = createBackgroundLifecycle(() => loop.busy || outcomes.writing);
      const revokeDispatch = provideAutomationDispatch(owner, dispatch);
      rollback.push(revokeDispatch);
      const manualRun = createManualRun({ store, dispatch, now });
      const revokeManualRun = provideAutomationManualRun(owner, (taskId) =>
        lifecycle.run(() => manualRun(taskId)),
      );
      rollback.push(revokeManualRun);
      const guard = <T>(work: () => Promise<T>) => lifecycle.run(work);
      const webhook = await startAutomationWebhook({ owner, store, dispatch, now, guard });
      rollback.push(() => void webhook.close());
      const tickIntervalMs = options.tickIntervalMs ?? AUTOMATION_SCHEDULE_TICK_MS;
      const progress = startSchedulerProgress({
        path: progressPath,
        intervalMs: tickIntervalMs,
        now,
        onError: (error) => reportAutomationError('定时任务调度状态落盘失败', error),
      });
      rollback.push(progress.close);
      const loop: ScheduleLoopController = startScheduleLoop({
        store,
        now,
        dispatch,
        paused: () => lifecycle.frozen,
        tickIntervalMs,
        ...(options.schedule === undefined ? {} : { schedule: options.schedule }),
        onRoundComplete: progress.markRoundComplete,
        onError: (error) => reportAutomationError('定时任务调度出错', error),
      });
      let closed = false;
      return {
        lifecycle,
        async close() {
          if (closed) {
            return;
          }
          closed = true;
          loop.stop();
          await webhook.close();
          await cancelScriptRuns(runtime);
          await loop.quiesce();
          progress.close();
          revokeManualRun();
          revokeDispatch();
          outcomes.stop();
          await outcomes.waitForWrites();
          revokeScheduler();
          revokeDowntime();
        },
      };
    } catch (error: unknown) {
      for (const cleanup of rollback.reverse()) {
        cleanup();
      }
      throw error;
    }
  });
}

export const automationBackgroundService = createAutomationBackgroundService();
