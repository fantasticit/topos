import { randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';

import { openSessionContext, openWorkspaceContext } from '@topos/core';
import type { InputResponder } from '@topos/core';
import type {
  PluginCliCommandContext,
  PluginCliRunChannel,
  PluginCliSession,
  PluginLegacyCliCompatibilityContribution,
  ProcessSupervisor,
} from '@topos/plugin-node-api';
import { legacyCliCompatibilityContribution } from '@topos/plugin-node-api';

import { externalAuthorizationRequest, inputTaskAuthorizer } from '../authorization.js';
import { bindExternalSession, readExternalBinding } from '../session-binding.js';
import { waitExternalConversation } from '../conversation-wait.js';
import { createStandaloneExternalRuntime } from './standalone-runtime.js';

const NO_USAGE = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 0,
  wallMs: 0,
};

export interface ExternalLegacyRunArgs {
  readonly prompt: string | undefined;
  readonly promptFile: string | undefined;
  readonly json: boolean;
  readonly interactive: boolean | undefined;
  readonly maxTurns: number | undefined;
  readonly sessionId: string | undefined;
  readonly agent: string | undefined;
  readonly project: string | undefined;
  readonly authorizeTask: boolean;
  readonly processSupervisor?: ProcessSupervisor | undefined;
}

function valueAt(argv: readonly string[], index: number): string | undefined {
  const value = argv[index];
  return value === undefined || value.startsWith('-') ? undefined : value;
}

function parseLegacyRun(argv: readonly string[]): ExternalLegacyRunArgs | undefined {
  const values: Record<string, string | boolean | undefined> = { authorizeTask: false };
  let prompt: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (!token.startsWith('-')) {
      if (prompt !== undefined) {
        return undefined;
      }
      prompt = token;
      continue;
    }
    if (token === '--json' || token === '--authorize-external-task') {
      values[token] = true;
      continue;
    }
    if (token === '--interactive' || token === '--no-interactive') {
      values.interactive = token === '--interactive';
      continue;
    }
    if (
      ![
        '-p',
        '--prompt-file',
        '--max-turns',
        '--session',
        '--agent',
        '--project',
        '--transport',
      ].includes(token)
    ) {
      return undefined;
    }
    const value = valueAt(argv, index + 1);
    if (value === undefined) {
      return undefined;
    }
    values[token] = value;
    index += 1;
  }
  const maxTurnsRaw = values['--max-turns'];
  const maxTurns = typeof maxTurnsRaw === 'string' ? Number.parseInt(maxTurnsRaw, 10) : undefined;
  if (maxTurns !== undefined && (!Number.isInteger(maxTurns) || maxTurns <= 0)) {
    return undefined;
  }
  const transport = values['--transport'];
  if (transport !== undefined && transport !== 'inproc' && transport !== 'stdio') {
    return undefined;
  }
  const promptFile = (values['-p'] ?? values['--prompt-file']) as string | undefined;
  if (prompt !== undefined && promptFile !== undefined) {
    return undefined;
  }
  return {
    prompt,
    promptFile,
    json: values['--json'] === true,
    interactive: values.interactive as boolean | undefined,
    maxTurns,
    sessionId: values['--session'] as string | undefined,
    agent: values['--agent'] as string | undefined,
    project: values['--project'] as string | undefined,
    authorizeTask: values['--authorize-external-task'] === true,
  };
}

type ExternalRuntime = ReturnType<typeof createStandaloneExternalRuntime>;

function createRuntime(
  context: PluginCliCommandContext,
  processSupervisor?: ProcessSupervisor,
): ExternalRuntime {
  return createStandaloneExternalRuntime({
    context: context.runtime,
    userId: context.userId,
    env: context.env,
    processSupervisor,
    ...(context.processRuns === undefined ? {} : { processRuns: context.processRuns }),
    openWorkspace: (workspaceId) =>
      openWorkspaceContext(context.runtime, {
        userId: context.userId,
        workspaceId,
        createIfMissing: true,
      }),
    openSession: (workspace, sessionId) => openSessionContext(workspace, { sessionId }),
  });
}

function inputResponder(channel: PluginCliRunChannel): InputResponder {
  return async (request) => {
    const reply = await channel.ask(request);
    return reply.type === 'input'
      ? {
          outcome: reply.outcome,
          ...(reply.value === undefined ? {} : { value: reply.value }),
          ...(reply.choiceId === undefined ? {} : { choiceId: reply.choiceId }),
          ...(reply.choiceIds === undefined ? {} : { choiceIds: reply.choiceIds }),
        }
      : { outcome: 'cancelled' as const };
  };
}

async function executeTurn(
  runtime: ExternalRuntime,
  sessionId: string,
  workspaceId: string,
  prompt: string,
  authorizeTask: boolean,
  channel: PluginCliRunChannel,
  showAuthorization: (text: string) => void,
) {
  const unlisten = runtime.listen((task, event) => {
    if (task.ownerSessionId !== sessionId || task.workspaceId !== workspaceId) {
      return;
    }
    if (event?.kind === 'text') {
      channel.emit({
        type: 'message.delta',
        channel: 'answer',
        text: event.text,
        messageId: task.id,
      });
    }
  });
  const unwork = runtime.emitWork(sessionId, workspaceId, channel.emit);
  const ask = inputResponder(channel);
  const authorize = authorizeTask
    ? async (request: Parameters<ReturnType<typeof inputTaskAuthorizer>>[0]) => {
        showAuthorization(externalAuthorizationRequest(request).prompt);
        return !channel.signal.aborted;
      }
    : inputTaskAuthorizer(ask, channel.signal);
  let cancelling: Promise<void> | undefined;
  const cancel = () => {
    cancelling ??= runtime.manager.repository
      .list(sessionId, workspaceId)
      .then(async (tasks) => {
        await Promise.all(
          tasks
            .filter((task) => ['running', 'queued', 'awaiting-authorization'].includes(task.status))
            .map((task) => runtime.manager.cancel(task.id, sessionId, workspaceId)),
        );
      })
      .catch(() => runtime.close());
  };
  channel.signal.addEventListener('abort', cancel, { once: true });
  try {
    const task = await runtime.submit(sessionId, workspaceId, prompt, authorize, channel.signal);
    let result = await runtime.manager.wait(task.id, sessionId, channel.signal);
    await waitExternalConversation(runtime.manager, sessionId, workspaceId, channel.signal);
    if (channel.signal.aborted) {
      await cancelling;
      result = await runtime.manager.wait(task.id, sessionId);
    }
    channel.emit({ type: 'message.end', channel: 'answer', messageId: task.id });
    return {
      status: result.status === 'completed' ? ('ok' as const) : ('error' as const),
      usage: NO_USAGE,
      ...(result.error === undefined
        ? {}
        : { error: { code: 'EXTERNAL_AGENT_FAILED', message: result.error } }),
    };
  } finally {
    await cancelling;
    unlisten();
    unwork();
    channel.signal.removeEventListener('abort', cancel);
  }
}

export async function createExternalLegacySession(
  context: PluginCliCommandContext,
  args: ExternalLegacyRunArgs,
): Promise<PluginCliSession> {
  const runtime = createRuntime(context, args.processSupervisor);
  await runtime.ready;
  let sessionId = args.sessionId ?? randomUUID();
  let opened = 0;
  let released = 0;
  const active: { channel?: PluginCliRunChannel } = {};
  const binding = await resolveBinding(runtime, context, args, sessionId);
  return {
    get sessionId() {
      return sessionId;
    },
    workspaceId: binding.workspaceId,
    modelName: binding.agent,
    get ledger() {
      return { runsOpened: opened, runsReleased: released, sessionsOpened: 1, workspacesOpened: 1 };
    },
    async beginTurn(spec, channel) {
      opened += 1;
      try {
        const rebound = { ...binding, sessionId };
        delete rebound.taskId;
        await bindExternalSession(
          context.runtime.docs,
          (await readExternalBinding(context.runtime.docs, sessionId, binding)) ?? rebound,
        );
        active.channel = channel;
        try {
          return await executeTurn(
            runtime,
            sessionId,
            binding.workspaceId,
            spec.prompt,
            args.authorizeTask,
            channel,
            context.io.err,
          );
        } finally {
          if (active.channel === channel) {
            delete active.channel;
          }
        }
      } finally {
        released += 1;
      }
    },
    async enqueue(text) {
      const channel = active.channel;
      if (channel === undefined) {
        throw new Error('当前轮次已结束，请直接发送下一条指令。');
      }
      if (text.trimStart().startsWith('/')) {
        throw new Error('请先停止当前轮次或等待执行结束，再使用会话命令。');
      }
      await runtime.submit(
        sessionId,
        binding.workspaceId,
        text,
        inputTaskAuthorizer(inputResponder(channel), channel.signal),
        channel.signal,
      );
    },
    renew() {
      sessionId = randomUUID();
      return sessionId;
    },
    useModel() {
      throw new Error('外部会话的执行引擎已固定，请新建会话选择其他引擎。');
    },
    async listWorkspaces() {
      return [binding.workspaceId];
    },
    async useWorkspace() {
      throw new Error('外部会话的项目目录已固定，请新建会话选择其他目录。');
    },
    dispose: () => runtime.close(),
  };
}

async function resolveBinding(
  runtime: ExternalRuntime,
  context: PluginCliCommandContext,
  args: ExternalLegacyRunArgs,
  sessionId: string,
) {
  let binding = await readExternalBinding(context.runtime.docs, sessionId, {
    userId: context.userId,
    workspaceId: context.workspaceId,
  });
  if (binding !== undefined) {
    if (
      (args.agent !== undefined && args.agent !== binding.agent) ||
      (args.project !== undefined && (await realpath(args.project)) !== binding.project)
    ) {
      throw new Error('恢复会话时不能替换原执行引擎或项目目录。');
    }
    return binding;
  }
  if (args.agent === undefined || args.project === undefined) {
    throw new Error('新建外部会话需要 --agent 和 --project。');
  }
  const project = await realpath(args.project);
  if (!(await stat(project)).isDirectory()) {
    throw new Error('项目路径必须是目录。');
  }
  const profile = (await runtime.profiles()).find((item) => item.id === args.agent && item.enabled);
  if (profile === undefined) {
    throw new Error('指定的 Agent 运行时不存在或已停用。');
  }
  binding = {
    userId: context.userId,
    engine: 'external',
    agent: profile.id,
    project,
    sessionId,
    workspaceId: context.workspaceId,
  };
  await bindExternalSession(context.runtime.docs, binding);
  return binding;
}

async function claim(context: PluginCliCommandContext): Promise<boolean> {
  const args = parseLegacyRun(context.argv);
  if (args?.agent !== undefined || args?.project !== undefined || args?.authorizeTask === true) {
    return true;
  }
  const delimiter = context.argv.indexOf('--');
  const tokens = context.argv.slice(0, delimiter < 0 ? undefined : delimiter);
  const sessionIndex = tokens.indexOf('--session');
  const sessionId = sessionIndex < 0 ? undefined : valueAt(tokens, sessionIndex + 1);
  return (
    sessionId !== undefined &&
    (await readExternalBinding(context.runtime.docs, sessionId, {
      userId: context.userId,
      workspaceId: context.workspaceId,
    })) !== undefined
  );
}

async function execute(context: PluginCliCommandContext): Promise<number> {
  const args = parseLegacyRun(context.argv);
  if (args === undefined || context.sessionHost === undefined) {
    context.io.err('旧会话参数无效，或当前 CLI 不支持持续会话宿主。');
    return 2;
  }
  const prompt =
    args.promptFile === undefined ? args.prompt : await readFile(args.promptFile, 'utf8');
  if ((prompt === undefined || prompt.trim() === '') && args.authorizeTask) {
    return 2;
  }
  return context.sessionHost.execute({
    prompt,
    json: args.json,
    interactive: args.interactive,
    maxTurns: args.maxTurns,
    sessionId: args.sessionId,
    openSession: () => createExternalLegacySession(context, args),
  });
}

export const externalLegacyRunCompatibility: PluginLegacyCliCompatibilityContribution =
  legacyCliCompatibilityContribution({ claim, execute });
