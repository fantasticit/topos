import type { AgentConfig, InputResponder, RunContext } from '@topos/core';
import {
  EXTERNAL_AGENT_NAMESPACE,
  inputTaskAuthorizer,
  type ExternalAgentHostRunPort,
} from '@topos/plugin-external-agent';
import type { ToposHost } from './host.js';
import { externalRuntimeIfOpen } from './external-agent-runtime.js';
import { openHostPluginUserScope } from './plugin-data-scopes.js';
import { enabledCapabilitiesOf } from './run-host-tools.js';

export async function withExternalAgent(
  host: ToposHost,
  run: RunContext,
  base: Partial<AgentConfig>,
  ask: InputResponder,
): Promise<Partial<AgentConfig>> {
  const requested = (await enabledCapabilitiesOf(host)).has('external-agent');
  if (requested) {
    await openHostPluginUserScope(host);
  }
  const runtime = requested ? externalRuntimeIfOpen(host) : undefined;
  const enabled = runtime !== undefined;
  const flags = { ...base.promptContext?.flags, externalAgent: enabled };
  const result = { ...base, promptContext: { ...base.promptContext, flags } };
  if (runtime === undefined) {
    return result;
  }
  await runtime.ready;
  const workspace = run.session.workspace;
  const config: ExternalAgentHostRunPort = {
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
  };
}
