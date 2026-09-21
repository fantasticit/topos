import type { AgentConfig, InputResponder, RunContext } from '@topos/core';
import { workStoreFor, type WorkExecutorRegistry } from '@topos/plugin-work';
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
import type { WorkRuntime } from './work-executors.js';

export function withExternalWorkRuntime(
  host: ToposHost,
  run: RunContext,
  runtime: WorkRuntime,
  onConfig: (config: AgentConfig) => void,
): WorkRuntime {
  return {
    registry: runtime.registry,
    ready(agent, config) {
      onConfig(config);
      bindExternalWorkStore(host, run, config);
      return runtime.ready(agent, config);
    },
  };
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
