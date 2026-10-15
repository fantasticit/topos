import { openSessionContext, openWorkspaceContext } from '@topos/core';
import {
  cliCommandContribution,
  type PluginCliCommandContext,
  type PluginCliCommandContribution,
} from '@topos/plugin-node-api';

import { readExternalConfig, removeExternalProfile, upsertExternalProfile } from '../config.js';
import { resumeExternalDelivery } from '../delivery-resolution.js';
import type { ExternalTask } from '../task-types.js';
import { parseExternalAgentCommand, type ExternalAgentCommandInput } from './cli-arguments.js';
import { createStandaloneExternalRuntime } from './standalone-runtime.js';
import { executeExternalCliRun } from './cli-run.js';
import { createExternalProfileProcessSupervisor } from './profile-check-control.js';

const EXIT_CODES = { OK: 0, ERROR: 1, USAGE: 2 } as const;

export const EXTERNAL_AGENT_USAGE = `用法：
  topos external-agent run [任务] --agent <档案> --project <目录>
    [--session <会话>] [--authorize-task] [-p <文件>] [--json]
    [--interactive|--no-interactive] [--max-turns <N>]
    新建或续用一个固定执行引擎与项目目录的外部会话；续用时只需 --session
  topos external-agent list|tasks
  topos external-agent upsert <档案> --provider codex|claude|gemini|antigravity
    --name <名称> --command <程序> --model <模型> --enabled true|false
  topos external-agent check|remove <档案>
  topos external-agent inspect|logs|diff|cancel <任务> --session <会话>
  topos external-agent diff <任务> --session <会话> --target-branch <分支>
  topos external-agent merge <任务> --session <会话> --fingerprint <审阅指纹>
    --target-branch <分支>
  topos external-agent resume-pending <任务> --session <会话> --instruction <轮次>`;

type ExternalRuntime = ReturnType<typeof createStandaloneExternalRuntime>;

export interface ExternalAgentCliDependencies {
  readonly createRuntime?: (context: PluginCliCommandContext) => ExternalRuntime;
}

function defaultRuntime(context: PluginCliCommandContext): ExternalRuntime {
  return createStandaloneExternalRuntime({
    context: context.runtime,
    userId: context.userId,
    env: context.env,
    ...(context.processes === undefined
      ? {}
      : { processSupervisor: createExternalProfileProcessSupervisor(context.processes) }),
    openWorkspace: (workspaceId) =>
      openWorkspaceContext(context.runtime, {
        userId: context.userId,
        workspaceId,
        createIfMissing: true,
      }),
    openSession: (workspace, sessionId) => openSessionContext(workspace, { sessionId }),
  });
}

function output(context: PluginCliCommandContext, value: unknown): void {
  context.io.out(JSON.stringify(value, null, 2));
}

function errorMessages(error: unknown): readonly string[] {
  if (error instanceof AggregateError) {
    return error.errors.flatMap(errorMessages);
  }
  return [error instanceof Error ? error.message : String(error)];
}

function reportError(context: PluginCliCommandContext, error: unknown): void {
  errorMessages(error).forEach(context.io.err);
}

async function profileCommand(
  input: Extract<ExternalAgentCommandInput, { action: 'list' | 'upsert' | 'remove' }>,
  context: PluginCliCommandContext,
): Promise<number> {
  if (input.action === 'list') {
    output(context, await readExternalConfig(context.runtime.docs));
  } else if (input.action === 'upsert') {
    output(context, await upsertExternalProfile(context.runtime.docs, input.profile));
  } else {
    output(context, await removeExternalProfile(context.runtime.docs, input.id));
  }
  return EXIT_CODES.OK;
}

async function resumePending(
  runtime: ExternalRuntime,
  task: ExternalTask,
  input: Extract<ExternalAgentCommandInput, { action: 'resume-pending' }>,
): Promise<unknown> {
  await resumeExternalDelivery(
    runtime.manager,
    task.id,
    input.sessionId,
    task.workspaceId,
    input.instructionId!,
    async () => true,
  );
  return runtime.manager.wait(task.id, input.sessionId, undefined, task.workspaceId);
}

async function taskAction(
  runtime: ExternalRuntime,
  input: Extract<ExternalAgentCommandInput, { sessionId: string }>,
  context: PluginCliCommandContext,
): Promise<number> {
  const task = await runtime.manager.repository.get(input.id, input.sessionId, context.workspaceId);
  if (input.action === 'inspect') {
    output(context, task);
  } else if (input.action === 'logs') {
    output(context, await runtime.manager.options.journal.read(task));
  } else if (input.action === 'cancel') {
    output(context, await runtime.manager.cancel(task.id, input.sessionId, context.workspaceId));
  } else if (input.action === 'resume-pending') {
    output(context, await resumePending(runtime, task, input));
  } else {
    if (['running', 'queued', 'awaiting-authorization'].includes(task.status)) {
      throw new Error('请先停止任务，再审阅差异或合入。');
    }
    if (input.action === 'diff') {
      output(
        context,
        await runtime.manager.diff(
          task.id,
          input.sessionId,
          input.targetBranch,
          context.workspaceId,
        ),
      );
    } else {
      output(
        context,
        await runtime.manager.merge(
          task.id,
          input.sessionId,
          input.fingerprint!,
          input.targetBranch,
          context.workspaceId,
        ),
      );
    }
  }
  return EXIT_CODES.OK;
}

async function runtimeCommand(
  input: Exclude<ExternalAgentCommandInput, { action: 'help' | 'list' | 'upsert' | 'remove' }>,
  context: PluginCliCommandContext,
  createRuntime: (context: PluginCliCommandContext) => ExternalRuntime,
): Promise<number> {
  const runtime = createRuntime(context);
  let code: number = EXIT_CODES.ERROR;
  try {
    await runtime.ready;
    if (input.action === 'check') {
      output(context, await runtime.check(input.id));
    } else if (input.action === 'tasks') {
      output(
        context,
        (await runtime.manager.repository.list()).filter(
          (task) => task.workspaceId === context.workspaceId,
        ),
      );
    } else {
      await taskAction(runtime, input, context);
    }
    code = EXIT_CODES.OK;
  } catch (error) {
    reportError(context, error);
  } finally {
    try {
      await runtime.close();
    } catch (error) {
      code = EXIT_CODES.ERROR;
      reportError(context, error);
    }
  }
  return code;
}

export async function executeExternalAgentCliCommand(
  context: PluginCliCommandContext,
  dependencies: ExternalAgentCliDependencies = {},
): Promise<number> {
  if (context.argv[0] === 'run') {
    return executeExternalCliRun({ ...context, argv: context.argv.slice(1) }, EXTERNAL_AGENT_USAGE);
  }
  const parsed = parseExternalAgentCommand(context.argv);
  if ('error' in parsed) {
    context.io.err(`${parsed.error}\n\n${EXTERNAL_AGENT_USAGE}`);
    return EXIT_CODES.USAGE;
  }
  if (parsed.input.action === 'help') {
    context.io.out(EXTERNAL_AGENT_USAGE);
    return EXIT_CODES.OK;
  }
  try {
    if (
      parsed.input.action === 'list' ||
      parsed.input.action === 'upsert' ||
      parsed.input.action === 'remove'
    ) {
      return await profileCommand(parsed.input, context);
    }
    return await runtimeCommand(
      parsed.input,
      context,
      dependencies.createRuntime ?? defaultRuntime,
    );
  } catch (error) {
    reportError(context, error);
    return EXIT_CODES.ERROR;
  }
}

export const externalAgentCliCommand: PluginCliCommandContribution = cliCommandContribution({
  execute: executeExternalAgentCliCommand,
});
