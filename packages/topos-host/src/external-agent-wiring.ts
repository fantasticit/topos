import type { AgentConfig, InputResponder, RunContext } from '@topos/core';
import type { WorkExecutorRegistry } from '@topos/plugin-work';
import {
  EXTERNAL_AGENT_NAMESPACE,
  externalAgentExtension,
  inputTaskAuthorizer,
  readExternalConfig,
  type ExternalToolsOptions,
} from '@topos/plugin-external-agent';
import type { ToposHost } from './host.js';
import { externalRuntimeFor } from './external-agent-runtime.js';
import { enabledCapabilitiesOf } from './run-host-tools.js';

export async function withExternalAgent(
  host: ToposHost,
  run: RunContext,
  base: Partial<AgentConfig>,
  registry: WorkExecutorRegistry,
  ask: InputResponder,
): Promise<Partial<AgentConfig>> {
  const enabled = (await enabledCapabilitiesOf(host)).has('external-agent');
  const flags = { ...base.promptContext?.flags, externalAgent: enabled };
  const result = { ...base, promptContext: { ...base.promptContext, flags } };
  if (!enabled) {
    return result;
  }
  const runtime = externalRuntimeFor(host);
  await runtime.ready;
  registry.register(EXTERNAL_AGENT_NAMESPACE, runtime.manager.executor);
  const workspace = run.session.workspace;
  const config: ExternalToolsOptions = {
    manager: runtime.manager,
    profiles: async () => (await readExternalConfig(host.process.docs)).profiles,
    list: () => runtime.list(),
    createSession: async (selection) =>
      (await host.createSession(undefined, workspace.workspaceId, selection)).sessionId,
    ownerSessionId: run.session.sessionId,
    workspaceId: workspace.workspaceId,
    project: workspace.scope.root,
    authorize: inputTaskAuthorizer(ask, run.signal),
    log: run.session.log,
    signal: run.signal,
  };
  return {
    ...result,
    extensions: { ...base.extensions, [EXTERNAL_AGENT_NAMESPACE]: config },
    agentExtensions: [...(base.agentExtensions ?? []), externalAgentExtension()],
  };
}
