import { randomUUID } from 'node:crypto';

import { runContribution, type PluginRunContribution } from '@topos/plugin-node-api';

import { CONTEXT_SEARCH_TOOL_NAME } from './context-search.js';
import { BLOB_READ_TOOL_NAME } from './blob-read.js';
import { ASSUMED_CONTEXT_WINDOW } from './context-usage-control.js';
import { CONTEXT_CONFIG_KEY, CONTEXT_PROMPT_FLAG, type ContextConfig } from './runtime.js';

function configuredContextWindow(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

/** Context owner 从本轮通用模型事实与历史改写策略原子物化自己的运行配置。 */
export function contextRunContribution(): PluginRunContribution {
  const lifecycleId = randomUUID();
  return runContribution({
    materialize(context) {
      const configured = configuredContextWindow(context.model.contextWindowTokens);
      const automatic =
        configured !== undefined && context.policy.automaticModelHistoryRewrite === true;
      const config: ContextConfig = {
        limitTokens: configured ?? ASSUMED_CONTEXT_WINDOW,
        limitSource: configured === undefined ? 'assumed' : 'configured',
        mode: automatic ? 'auto' : 'notify',
        lifecycleId,
      };
      return {
        extensions: { [CONTEXT_CONFIG_KEY]: config },
        promptFlags: { [CONTEXT_PROMPT_FLAG]: automatic },
        optionalExpertToolNames: [BLOB_READ_TOOL_NAME, CONTEXT_SEARCH_TOOL_NAME],
      };
    },
  });
}
