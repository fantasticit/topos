import {
  agentExtensionContribution,
  promptContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
import { WORK_EXECUTOR_SLOT } from '@topos/plugin-work';

import { SUBAGENT_REPORT_EVENT, subagentReportReplayEntry } from './events.js';
import {
  SUBAGENT_ASK_PROMPT_FLAG,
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
    // 确认闸那一小节的动态标志由本插件声明；赋值在运行附件里（`runtime.ts`）。
    registrar.register(
      'prompt',
      SUBAGENT_PROMPT_ID,
      promptContribution({ ...subagentPromptDir(), flagNames: [SUBAGENT_ASK_PROMPT_FLAG] }),
    );
    // 模型投影已在写入时内联封存（`./events.ts`），这里只登记观察面的投影。
    registrar.register('event', SUBAGENT_REPORT_EVENT, { replayEntry: subagentReportReplayEntry });
    registrar.register('interceptor', 'subagent-agent-extension', agent);
    registrar.register('run', 'subagent-runtime', subagentRunContribution());
    registrar.register('consumed-slot', WORK_EXECUTOR_SLOT, subagentWorkExecutorProvider);
  },
});

export default plugin;
