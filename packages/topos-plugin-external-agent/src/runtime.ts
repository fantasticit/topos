import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_PRE_STEP, type SectionOrigin } from '@topos/core';
import type { AgentExtension } from '@topos/core/extension';
import { EXTERNAL_AGENT_NAMESPACE } from './config.js';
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

export function externalAgentExtension(): AgentExtension {
  return ({ run, config }) => {
    const options = config.extensions?.[EXTERNAL_AGENT_NAMESPACE] as
      ExternalToolsOptions | undefined;
    if (
      options === undefined ||
      options.ownerSessionId !== run.session.sessionId ||
      options.workspaceId !== run.session.workspace.workspaceId ||
      options.manager.options.userId !== run.session.workspace.userId
    ) {
      return undefined;
    }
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
