import { randomUUID } from 'node:crypto';
import type { AgentConfig, InputResponder, RunContext, AgentEventSink } from '@topos/core';
import {
  WORK_CONFIG_KEY,
  createWorkExecutorRegistry,
  workConfigOf,
  workStoreFor,
} from '@topos/plugin-work';
import {
  EXTERNAL_AGENT_NAMESPACE,
  externalAgentExtension,
  inputTaskAuthorizer,
  type ExternalToolsOptions,
} from '@topos/plugin-external-agent';
import { cliExternalRuntime } from './external-runtime.js';
import { capabilityEnabled, ENV_KEYS, type EnvTable } from './config.js';

export async function withCliExternalAgent(
  run: RunContext,
  base: Partial<AgentConfig>,
  env: EnvTable,
  ask: InputResponder,
  emit: AgentEventSink,
): Promise<Partial<AgentConfig>> {
  const enabled =
    capabilityEnabled(env, ENV_KEYS.work) && capabilityEnabled(env, ENV_KEYS.externalAgent);
  const result = {
    ...base,
    promptContext: {
      ...base.promptContext,
      flags: { ...base.promptContext?.flags, externalAgent: enabled },
    },
  };
  if (!enabled) {
    return result;
  }
  const workspace = run.session.workspace;
  const runtime = cliExternalRuntime(workspace.process, workspace.userId, env);
  await runtime.ready;
  const work = workConfigOf(base);
  if (work === undefined) {
    throw new Error('外部 Agent 需要工作项能力。');
  }
  const registry =
    work.executors ??
    createWorkExecutorRegistry({
      onStalled(problem) {
        throw new Error(JSON.stringify(problem));
      },
    });
  registry.register(EXTERNAL_AGENT_NAMESPACE, runtime.manager.executor);
  const config: ExternalToolsOptions = {
    manager: runtime.manager,
    profiles: runtime.profiles,
    list: runtime.list,
    createSession: async () => randomUUID(),
    ownerSessionId: run.session.sessionId,
    workspaceId: workspace.workspaceId,
    project: workspace.scope.root,
    authorize: inputTaskAuthorizer(ask, run.signal),
    log: run.session.log,
    signal: run.signal,
  };
  const liveEmit: AgentEventSink = (event) => {
    if (!run.signal.aborted) {
      emit(event);
    }
  };
  const wired = {
    ...result,
    events: liveEmit,
    extensions: {
      ...base.extensions,
      [WORK_CONFIG_KEY]: { ...work, executors: registry },
      [EXTERNAL_AGENT_NAMESPACE]: config,
    },
    agentExtensions: [...(base.agentExtensions ?? []), externalAgentExtension()],
  };
  const store = workStoreFor(run, wired);
  if (store === undefined) {
    throw new Error('外部执行者无法取得工作项存储。');
  }
  const releaseStore = runtime.useWorkStore(workspace.workspaceId, run.session.sessionId, store);
  const releaseSink = runtime.emitWork(run.session.sessionId, workspace.workspaceId, liveEmit);
  const release = () => {
    releaseStore();
    releaseSink();
  };
  if (run.signal.aborted) {
    release();
  } else {
    run.signal.addEventListener('abort', release, { once: true });
  }
  return wired;
}
