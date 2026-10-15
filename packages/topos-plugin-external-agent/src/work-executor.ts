import type { AgentConfig, Tool } from '@topos/core';
import {
  workStoreFor,
  type WorkExecutor,
  type WorkExecutorProvider,
  type WorkExecutorProviderContext,
} from '@topos/plugin-work';

import { EXTERNAL_AGENT_NAMESPACE } from './config.js';
import type { ExternalRunRuntime } from './plugin-lifecycle.js';

/** provider 只租用 owner lifecycle 已创建的 manager，不再反读 Host 注入的配置口袋。 */
export function createExternalAgentWorkExecutorProvider(
  runtimeFor: (run: WorkExecutorProviderContext['run']) => ExternalRunRuntime | undefined,
): WorkExecutorProvider {
  return Object.freeze({
    create(context: WorkExecutorProviderContext) {
      let runtime = runtimeFor(context.run);
      let releaseWorkStore: (() => void) | undefined;
      let releaseWorkSink: (() => void) | undefined;
      const executor: WorkExecutor = {
        start(item) {
          const active = runtime?.manager.executor;
          if (active === undefined) {
            throw new Error('外部执行者尚未完成运行时装配。');
          }
          return active.start(item);
        },
        isRunning(item) {
          return runtime?.manager.executor.isRunning?.(item) ?? false;
        },
        cancel(item, reason) {
          return runtime?.manager.executor.cancel?.(item, reason);
        },
      };
      return Object.freeze({
        executors: Object.freeze({ [EXTERNAL_AGENT_NAMESPACE]: executor }),
        ready(_agent: { readonly tools: readonly Tool[] }, config: AgentConfig) {
          if (releaseWorkStore !== undefined) {
            return;
          }
          runtime = runtimeFor(context.run);
          if (runtime === undefined) {
            throw new Error('外部执行者无法取得 owner runtime。');
          }
          const store = workStoreFor(context.run, config);
          if (store === undefined) {
            throw new Error('外部执行者无法取得工作项存储。');
          }
          releaseWorkStore = runtime.useWorkStore(
            context.run.session.workspace.workspaceId,
            context.run.session.sessionId,
            store,
          );
          if (runtime.emitWork !== undefined && config.events !== undefined) {
            releaseWorkSink = runtime.emitWork(
              context.run.session.sessionId,
              context.run.session.workspace.workspaceId,
              config.events,
            );
          }
        },
        // manager 是 user 级资源，不归一次 run 的执行体句柄关闭。
        dispose() {
          const releaseSink = releaseWorkSink;
          const releaseStore = releaseWorkStore;
          releaseWorkSink = undefined;
          releaseWorkStore = undefined;
          releaseSink?.();
          releaseStore?.();
        },
      });
    },
  });
}

/** 无 lifecycle 的嵌入方显式得到空 provider，不允许回退读取 AgentConfig。 */
export const externalAgentWorkExecutorProvider: WorkExecutorProvider = Object.freeze({
  create: () => Object.freeze({ executors: Object.freeze({}), dispose() {} }),
});
