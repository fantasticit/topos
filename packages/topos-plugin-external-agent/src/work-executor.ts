import type { WorkExecutorProvider, WorkExecutorProviderContext } from '@topos/plugin-work';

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
      return Object.freeze({
        executors: Object.freeze({ [EXTERNAL_AGENT_NAMESPACE]: runtime.manager.executor }),
        // manager 是 user 级资源，不归一次 run 的执行体句柄关闭。
        dispose() {},
      });
    },
  });
}

/** 无 lifecycle 的嵌入方显式得到空 provider，不允许回退读取 AgentConfig。 */
export const externalAgentWorkExecutorProvider: WorkExecutorProvider =
  createExternalAgentWorkExecutorProvider(() => undefined);
