import {
  runContribution,
  type PluginRunContribution,
  type PluginRunAttachmentContext,
} from '@topos/plugin-node-api';

import type { ExternalPluginLifecycle } from './plugin-lifecycle.js';

type EnsureRuntime = ExternalPluginLifecycle['ensureRuntime'];

/** 运行附件只确保 user runtime 已就绪；资源所有权仍由四层 lifecycle 持有。 */
export function externalAgentRunContribution(ensureRuntime: EnsureRuntime): PluginRunContribution {
  return runContribution({
    materialize: () => ({}),
    async attach(context: PluginRunAttachmentContext) {
      await ensureRuntime(context.run, context.environment);
      return Object.freeze({ config: context.config, close() {} });
    },
  });
}
