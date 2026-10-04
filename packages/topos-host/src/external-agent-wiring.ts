import type { AgentConfig, InputResponder, RunContext } from '@topos/core';
import { workStoreFor } from '@topos/plugin-work';
import {
  EXTERNAL_AGENT_NAMESPACE,
  inputTaskAuthorizer,
  type ExternalAgentHostRunPort,
} from '@topos/plugin-external-agent';
import type { ToposHost } from './host.js';
import { externalRuntimeFor, externalRuntimeIfOpen } from './external-agent-runtime.js';
import { openHostPluginUserScope } from './plugin-data-scopes.js';
import { enabledCapabilitiesOf } from './run-host-tools.js';

export function readyExternalWorkRuntime(
  host: ToposHost,
  run: RunContext,
  config: AgentConfig,
): void {
  bindExternalWorkStore(host, run, config);
}

/** 注册当前运行的发布型工作存储；运行结束时只撤下绑定，后台任务继续归会话所有。 */
function bindExternalWorkStore(host: ToposHost, run: RunContext, config: AgentConfig): void {
  if (config.extensions?.[EXTERNAL_AGENT_NAMESPACE] === undefined) {
    return;
  }
  const store = workStoreFor(run, config);
  if (store === undefined) {
    throw new Error('Agent 运行时执行器需要工作项存储。');
  }
  const release = externalRuntimeFor(host).useWorkStore(
    run.session.workspace.workspaceId,
    run.session.sessionId,
    store,
  );
  if (run.signal.aborted) {
    release();
  } else {
    run.signal.addEventListener('abort', release, { once: true });
  }
}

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
