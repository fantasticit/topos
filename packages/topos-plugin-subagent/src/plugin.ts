import {
  agentExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
import { WORK_EXECUTOR_SLOT } from '@topos/plugin-work';

import {
  SUBAGENT_REPORT_EVENT,
  projectSubagentReport,
  subagentReportReplayEntry,
} from './events.js';
import {
  SUBAGENT_PROMPT_ID,
  subagentAgentExtension,
  subagentPromptDir,
  subagentRunContribution,
} from './runtime.js';
import { SUBAGENT_TOOL_NAMES } from './tools.js';
import { subagentWorkExecutorProvider } from './work-executor.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const agent = agentExtensionContribution(subagentAgentExtension());
    for (const toolId of SUBAGENT_TOOL_NAMES) {
      registrar.register('tool', toolId, agent);
    }
    registrar.register('prompt', SUBAGENT_PROMPT_ID, subagentPromptDir());
    registrar.register('event', SUBAGENT_REPORT_EVENT, {
      project: projectSubagentReport,
      replayEntry: subagentReportReplayEntry,
    });
    registrar.register('interceptor', 'subagent-agent-extension', agent);
    registrar.register('run', 'subagent-runtime', subagentRunContribution());
    registrar.register('consumed-slot', WORK_EXECUTOR_SLOT, subagentWorkExecutorProvider);
  },
});

export default plugin;
