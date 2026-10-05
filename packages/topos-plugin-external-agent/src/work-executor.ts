import type { AgentConfig, Tool } from '@topos/core';
import {
  workStoreFor,
  type WorkExecutorProvider,
  type WorkExecutorProviderContext,
} from '@topos/plugin-work';

import { EXTERNAL_AGENT_NAMESPACE } from './config.js';
import type { createExternalOwnedRuntime } from './node/host-runtime.js';

type ExternalOwnedRuntime = ReturnType<typeof createExternalOwnedRuntime>;

/** provider 只租用 owner lifecycle 已创建的 manager，不再反读 Host 注入的配置口袋。 */
export function createExternalAgentWorkExecutorProvider(
  runtimeFor: (run: WorkExecutorProviderContext['run']) => ExternalOwnedRuntime | undefined,
): WorkExecutorProvider {
  return Object.freeze({
    create(context: WorkExecutorProviderContext) {
      const runtime = runtimeFor(context.run);
      if (runtime === undefined) {
        return Object.freeze({ executors: Object.freeze({}), dispose() {} });
      }
      let releaseWorkStore: (() => void) | undefined;
      return Object.freeze({
        executors: Object.freeze({ [EXTERNAL_AGENT_NAMESPACE]: runtime.manager.executor }),
        ready(_agent: { readonly tools: readonly Tool[] }, config: AgentConfig) {
          if (releaseWorkStore !== undefined) {
            return;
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
        },
        // manager 是 user 级资源，不归一次 run 的执行体句柄关闭。
        dispose() {
          const release = releaseWorkStore;
          releaseWorkStore = undefined;
          release?.();
        },
      });
    },
  });
}

/** 无 lifecycle 的嵌入方显式得到空 provider，不允许回退读取 AgentConfig。 */
export const externalAgentWorkExecutorProvider: WorkExecutorProvider =
  createExternalAgentWorkExecutorProvider(() => undefined);
