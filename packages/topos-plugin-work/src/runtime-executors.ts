import type { AgentConfig, RunContext } from '@topos/core';
import {
  createWorkExecutorRegistry,
  type WorkDispatchOutcome,
  type WorkExecutorRegistry,
} from './executors.js';
import { createWorkSettler } from './settle.js';
import { workStoreFor } from './runtime.js';
import type { SessionJobPool } from './session-jobs.js';
import type { WorkItem } from './types.js';
import { rollbackStalled, stalledMessage } from './stalled.js';

export interface WorkExecutionHandle {
  readonly registry: WorkExecutorRegistry;
  configure(config: AgentConfig): void;
  addInFlight(source: () => readonly string[]): void;
  flush(): Promise<void>;
}

/** 执行者可由其它插件注册，工作项包不认识团队或子代理。 */
export function createWorkExecutionHandle(
  run: RunContext,
  jobs: SessionJobPool,
): WorkExecutionHandle {
  let config: AgentConfig | undefined;
  const dispatching = new Map<string, WorkItem>();
  const pending = new Set<Promise<void>>();
  const inFlight = [() => jobs.inFlight()];
  const notify = (message: string): void =>
    config?.events?.({ type: 'notice', level: 'warn', code: 'WORK_DISPATCH', message });
  const registry = createWorkExecutorRegistry({
    onStalled(stalled) {
      const dispatched = dispatching.get(stalled.workId);
      const store = config === undefined ? undefined : workStoreFor(run, config);
      if (dispatched === undefined || store === undefined) {
        notify(`工作项 ${stalled.workId} 未能启动，任务清单尚未就绪。`);
        return;
      }
      const recovery = (async () => {
        const result = await rollbackStalled({
          store,
          dispatched,
          inFlight: () => inFlight.flatMap((source) => source()),
          reason: stalled.kind === 'unregistered' ? '尚未安装对应的执行能力。' : stalled.message,
        });
        notify(stalledMessage(stalled, result));
      })().catch((error: unknown) => {
        notify(`工作项 ${stalled.workId} 恢复失败：${String(error)}`);
      });
      pending.add(recovery);
      void recovery.finally(() => pending.delete(recovery));
    },
    onCancelFailed: (workId, error) => notify(`工作项 ${workId} 取消失败：${String(error)}`),
    executors: {
      job: {
        start(item) {
          if (config === undefined || config.shell === undefined) {
            throw new Error('后台作业缺少运行配置或命令解释器。');
          }
          const store = workStoreFor(run, config);
          if (store === undefined) {
            throw new Error('后台作业缺少任务清单。');
          }
          const settler = createWorkSettler({
            store,
            emit: config.events,
            onRejected: (rejection) =>
              notify(`工作项 ${rejection.workId} 结果写入失败：${rejection.message}`),
          });
          jobs.start(item, {
            runner: run.session.workspace.process.runner,
            blobs: run.session.workspace.process.blobs,
            cwd: run.session.workspace.scope.root,
            env: config.env ?? {},
            shell: config.shell,
            onFinished: async (outcome) => {
              await settler.settleJob(outcome);
            },
          });
        },
        cancel(item) {
          jobs.cancel(item.id);
        },
      },
    },
  });
  const tracked: WorkExecutorRegistry = {
    ...registry,
    async dispatch(item): Promise<WorkDispatchOutcome> {
      dispatching.set(item.id, item);
      try {
        return await registry.dispatch(item);
      } finally {
        dispatching.delete(item.id);
      }
    },
  };
  return {
    registry: tracked,
    configure: (value) => {
      config = value;
    },
    addInFlight: (source) => {
      inFlight.push(source);
    },
    async flush() {
      await Promise.all([...pending]);
    },
  };
}
