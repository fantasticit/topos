import type { AgentExtension } from '@topos/core/extension';
import { subagentAgentExtension } from '@topos/plugin-subagent';
import { teamAgentExtension } from '@topos/plugin-team';
import { workAgentExtension } from '@topos/plugin-work';

import { collaborationAgentExtension, collaborationBrokerFor } from './collaboration-broker.js';
import type { ToposHost } from './host.js';

export function runAgentExtensionsFor(host: ToposHost): readonly AgentExtension[] {
  return [
    workAgentExtension(),
    subagentAgentExtension(),
    collaborationAgentExtension(collaborationBrokerFor(host)),
    teamAgentExtension(),
  ];
}
