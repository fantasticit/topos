import {
  agentExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { SUBAGENT_REPORT_EVENT, projectSubagentReport } from './events.js';
import { SUBAGENT_PROMPT_FLAG, subagentAgentExtension, subagentPromptDir } from './runtime.js';
import { SUBAGENT_TOOL_NAMES } from './tools.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const agent = agentExtensionContribution(subagentAgentExtension());
    for (const toolId of SUBAGENT_TOOL_NAMES) {
      registrar.register('tool', toolId, agent);
    }
    registrar.register(
      'prompt',
      SUBAGENT_PROMPT_FLAG,
      Object.freeze({ directory: subagentPromptDir }),
    );
    registrar.register('event', SUBAGENT_REPORT_EVENT, projectSubagentReport);
    registrar.register('interceptor', 'subagent-agent-extension', agent);
  },
});

export default plugin;
