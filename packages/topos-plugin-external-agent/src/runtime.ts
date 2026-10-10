import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { AGENT_PRE_STEP, type SectionOrigin } from '@topos/core';
import type { AgentExtension } from '@topos/core/extension';
import { EXTERNAL_AGENT_NAMESPACE } from './config.js';
import { inputTaskAuthorizer } from './authorization.js';
import { createExternalTools, type ExternalToolsOptions } from './tools.js';
import type { ExternalSessionSelection } from './session-binding.js';
import { deliverExternalInbox } from './delivery.js';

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

interface ExternalAgentRunRuntime {
  readonly manager: ExternalToolsOptions['manager'];
  readonly profiles: ExternalToolsOptions['profiles'];
  readonly list: ExternalToolsOptions['list'];
}

/**
 * 委派任务的会话怎么来：组合根交了用户资源时，本插件新建一条普通会话并把它固定交给所选运行时
 * （`session-bind.ts`）；没交（命令行按轮次装配）时只取一个标识，任务会话由任务日志按需落盘。
 */
export type ExternalSessionFactory = (
  workspaceId: string,
  selection: ExternalSessionSelection,
) => Promise<string>;

export function externalAgentExtension(
  runtimeFor: (run: Parameters<AgentExtension>[0]['run']) => ExternalAgentRunRuntime | undefined,
  sessionFactoryFor: (
    run: Parameters<AgentExtension>[0]['run'],
  ) => ExternalSessionFactory | undefined = () => undefined,
): AgentExtension {
  return ({ run, config }) => {
    const runtime = runtimeFor(run);
    if (runtime === undefined || runtime.manager.options.userId !== run.session.workspace.userId) {
      return undefined;
    }
    const workspace = run.session.workspace;
    const createSession = sessionFactoryFor(run);
    const runOptions = {
      createSession: async (selection: ExternalSessionSelection) =>
        createSession === undefined
          ? randomUUID()
          : createSession(workspace.workspaceId, selection),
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
