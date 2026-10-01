import {
  agentExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { EXTERNAL_AGENT_NAMESPACE } from './config.js';
import { EXTERNAL_MESSAGE_EVENT } from './conversation-message.js';
import { EXTERNAL_RESULT_EVENT, projectExternalResult } from './delivery.js';
import { externalAgentExtension, externalPromptDir } from './runtime.js';
import { externalAgentInputTransform } from './input-transform.js';
import {
  EXTERNAL_CANCEL_TOOL_NAME,
  EXTERNAL_DISPATCH_TOOL_NAME,
  EXTERNAL_INSPECT_TOOL_NAME,
  EXTERNAL_LIST_TOOL_NAME,
  EXTERNAL_SEND_TOOL_NAME,
  EXTERNAL_WAIT_TOOL_NAME,
} from './tools.js';

const TOOL_NAMES = [
  EXTERNAL_LIST_TOOL_NAME,
  EXTERNAL_DISPATCH_TOOL_NAME,
  EXTERNAL_SEND_TOOL_NAME,
  EXTERNAL_INSPECT_TOOL_NAME,
  EXTERNAL_WAIT_TOOL_NAME,
  EXTERNAL_CANCEL_TOOL_NAME,
] as const;

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const agent = agentExtensionContribution(externalAgentExtension());
    for (const toolId of TOOL_NAMES) {
      registrar.register('tool', toolId, agent);
    }
    registrar.register('prompt', 'external-agent', externalPromptDir());
    registrar.register('event', EXTERNAL_MESSAGE_EVENT, projectExternalResult);
    registrar.register('event', EXTERNAL_RESULT_EVENT, projectExternalResult);
    registrar.register('interceptor', EXTERNAL_AGENT_NAMESPACE, agent);
    registrar.register('input-transform', 'external-agent-mention', externalAgentInputTransform);
  },
});

export default plugin;
