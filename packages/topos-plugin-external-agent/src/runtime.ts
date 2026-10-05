import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { AGENT_PRE_STEP, type SectionOrigin } from '@topos/core';
import type { AgentExtension } from '@topos/core/extension';
import { EXTERNAL_AGENT_NAMESPACE } from './config.js';
import { inputTaskAuthorizer } from './authorization.js';
import { createExternalTools, type ExternalToolsOptions } from './tools.js';
import { deliverExternalInbox, registerExternalProjection } from './delivery.js';

export const EXTERNAL_PROMPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../prompts',
);
export function externalPromptDir(): { dir: string; origin: SectionOrigin } {
  return {
    dir: EXTERNAL_PROMPTS_DIR,
    origin: { kind: 'plugin', plugin: '@topos/plugin-external-agent' },
  };
}

export type ExternalAgentHostRunPort = Omit<ExternalToolsOptions, 'manager' | 'profiles' | 'list'>;

interface ExternalAgentRunRuntime {
  readonly manager: ExternalToolsOptions['manager'];
  readonly profiles: ExternalToolsOptions['profiles'];
  readonly list: ExternalToolsOptions['list'];
}

export function externalAgentExtension(
  runtimeFor: (run: Parameters<AgentExtension>[0]['run']) => ExternalAgentRunRuntime | undefined,
): AgentExtension {
  return ({ run, config }) => {
    const host = config.extensions?.[EXTERNAL_AGENT_NAMESPACE] as
      ExternalAgentHostRunPort | undefined;
    const runtime = runtimeFor(run);
    if (
      runtime === undefined ||
      (host !== undefined && host.ownerSessionId !== run.session.sessionId) ||
      (host !== undefined && host.workspaceId !== run.session.workspace.workspaceId) ||
      runtime.manager.options.userId !== run.session.workspace.userId
    ) {
      return undefined;
    }
    const workspace = run.session.workspace;
    const runOptions: ExternalAgentHostRunPort = host ?? {
      createSession: async () => randomUUID(),
      ownerSessionId: run.session.sessionId,
      workspaceId: workspace.workspaceId,
      project: workspace.scope.root,
      authorize: inputTaskAuthorizer(config.ask, run.signal),
      log: run.session.log,
      signal: run.signal,
    };
    const options: ExternalToolsOptions = {
      ...runOptions,
      manager: runtime.manager,
      profiles: runtime.profiles,
      list: runtime.list,
    };
    registerExternalProjection();
    return {
      tools: createExternalTools(options),
      prepare: () =>
        deliverExternalInbox(options.manager, run.session.log, run.session.workspace.workspaceId),
      interceptors: [
        {
          id: EXTERNAL_AGENT_NAMESPACE,
          order: 110,
          attach: () =>
            run.session.workspace.process.registry.events.use(
              AGENT_PRE_STEP,
              async (_payload, next) => {
                await deliverExternalInbox(
                  options.manager,
                  run.session.log,
                  run.session.workspace.workspaceId,
                );
                return next();
              },
            ),
        },
      ],
      // 外部任务属于会话，运行结束不等待、不取消，也不释放进程监督器。
    };
  };
}
