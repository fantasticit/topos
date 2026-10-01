import {
  agentExtensionContribution,
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { TEAM_ADMIN_TOOL_NAMES } from './admin-tools.js';
import { AGENT_COLLABORATION_SURFACE } from './browser.js';
import { MEMBER_WAKEUP_EVENT, projectMemberWakeup } from './events.js';
import {
  TEAM_ADMIN_PROMPT_FLAG,
  TEAM_MEMBER_PROMPT_FLAG,
  TEAM_PROMPT_FLAG,
  teamAgentExtension,
  teamPromptDir,
  teamToolExtension,
} from './runtime.js';
import { TEAM_TOOL_NAMES } from './tools.js';
import { AGENT_CONTROL_METHODS, agentControl } from './node/agent-control.js';
import { TEAM_CONTROL_METHODS, teamControl } from './node/team-control.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const tools = toolExtensionContribution(teamToolExtension());
    for (const toolId of [...TEAM_TOOL_NAMES, ...TEAM_ADMIN_TOOL_NAMES]) {
      registrar.register('tool', toolId, tools);
    }
    for (const promptId of [TEAM_PROMPT_FLAG, TEAM_MEMBER_PROMPT_FLAG, TEAM_ADMIN_PROMPT_FLAG]) {
      registrar.register('prompt', promptId, Object.freeze({ directory: teamPromptDir }));
    }
    registrar.register('event', MEMBER_WAKEUP_EVENT, projectMemberWakeup);
    registrar.register(
      'interceptor',
      'team-agent-extension',
      agentExtensionContribution(teamAgentExtension()),
    );
    for (const method of AGENT_CONTROL_METHODS) {
      registrar.register('control', method, agentControl);
    }
    for (const method of TEAM_CONTROL_METHODS) {
      registrar.register('control', method, teamControl);
    }
    registrar.register(
      'surface',
      AGENT_COLLABORATION_SURFACE.id,
      Object.freeze({
        definition: AGENT_COLLABORATION_SURFACE,
        entry: './surface/entry.js',
        export: 'agentCollaborationSurface',
      }),
    );
  },
});

export default plugin;
