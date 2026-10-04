import { randomUUID } from 'node:crypto';
import type { AgentConfig, InputResponder, RunContext, AgentEventSink } from '@topos/core';
import { WORK_CONFIG_KEY, workConfigOf, workStoreFor, type WorkConfig } from '@topos/plugin-work';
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
    throw new Error('Agent 运行时需要工作项能力。');
  }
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
      [WORK_CONFIG_KEY]: work,
      [EXTERNAL_AGENT_NAMESPACE]: config,
    },
    agentExtensions: [...(base.agentExtensions ?? []), externalAgentExtension(() => runtime)],
  };
  return wired;
}

/** Work owner 完成槽聚合后再绑定外部运行时，避免缓存一份未包派发层的存储。 */
export async function bindCliExternalAgent(
  run: RunContext,
  config: Partial<AgentConfig>,
  env: EnvTable,
  emit: AgentEventSink,
): Promise<void> {
  if (config.extensions?.[EXTERNAL_AGENT_NAMESPACE] === undefined) {
    return;
  }
  const work = workConfigOf(config) as
    | (WorkConfig & {
        readonly executorAccess?: { registered(): readonly string[] } | undefined;
      })
    | undefined;
  if (work?.executorAccess?.registered().includes(EXTERNAL_AGENT_NAMESPACE) !== true) {
    // 直接嵌入 CLI、未提供统一插件注册表时，外部运行时沿用自身的领域内后备存储。
    return;
  }
  const workspace = run.session.workspace;
  const runtime = cliExternalRuntime(workspace.process, workspace.userId, env);
  await runtime.ready;
  const liveEmit: AgentEventSink = (event) => {
    if (!run.signal.aborted) {
      emit(event);
    }
  };
  const store = workStoreFor(run, config);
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
}
