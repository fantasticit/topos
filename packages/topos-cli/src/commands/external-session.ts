import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import type { Usage } from '@topos/core/protocol';
import {
  bindExternalSession,
  inputTaskAuthorizer,
  externalAuthorizationRequest,
  readExternalBinding,
  waitExternalConversation,
} from '@topos/plugin-external-agent';
import type { ProcessSupervisor } from '@topos/plugin-node-api';
import { createInProcessTransportPair } from '../transport/inproc.js';
import type { ReplSession, TurnSpec } from '../repl/types.js';
import type { EnvTable } from './config.js';
import { resolveHome, resolveSettings } from './settings.js';
import { openProcess } from './runtime-scopes.js';
import { createCliExternalRuntime } from './external-runtime.js';
import { respondersOf } from './runtime-run-body.js';
import { serveRun, type RunChannel } from './serve.js';

export interface ExternalSessionOptions {
  readonly env: EnvTable;
  readonly homedir?: string | undefined;
  readonly sessionId?: string | undefined;
  readonly agent?: string | undefined;
  readonly project?: string | undefined;
  readonly authorizeTask?: boolean | undefined;
  readonly showAuthorization: (text: string) => void;
  readonly supervisor?: ProcessSupervisor | undefined;
}
const NO_USAGE: Usage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 0,
  wallMs: 0,
};

export async function openExternalSession(
  options: ExternalSessionOptions,
): Promise<ReplSession & { close(): Promise<void> }> {
  const context = openProcess({
    home: resolveHome(options.env, { homedir: options.homedir }),
    env: options.env,
    homedir: options.homedir,
  });
  let openedRuntime: ReturnType<typeof createCliExternalRuntime> | undefined;
  try {
    const settings = await resolveSettings(context, options.env);
    const runtime = createCliExternalRuntime(
      context,
      settings.userId,
      options.env,
      options.supervisor,
    );
    openedRuntime = runtime;
    let sessionId = options.sessionId ?? randomUUID();
    let opened = 0;
    let released = 0;
    const active: { channel?: RunChannel } = {};
    await runtime.ready;
    const binding = await resolveBinding(runtime, options, sessionId, settings.workspaceId);
    const workspaceId = binding.workspaceId;
    const selected = binding;
    let closing: Promise<void> | undefined;
    const close = () => (closing ??= runtime.close().finally(() => context.dispose()));
    return {
      get sessionId() {
        return sessionId;
      },
      get workspaceId() {
        return workspaceId;
      },
      modelName: selected.agent,
      get ledger() {
        return {
          runsOpened: opened,
          runsReleased: released,
          sessionsOpened: 1,
          workspacesOpened: 1,
        };
      },
      async beginTurn(spec: TurnSpec) {
        await runtime.ready;
        await bindExternalSession(
          context.docs,
          (await readExternalBinding(context.docs, sessionId, selected)) ??
            newSessionBinding(selected, sessionId),
        );
        const pair = createInProcessTransportPair();
        opened++;
        const finished = serveRun({
          server: pair.server,
          runId: spec.runId,
          body: (channel) =>
            withActiveChannel(active, channel, () =>
              executeTurn(runtime, sessionId, workspaceId, spec, channel, options),
            ),
        }).finally(() => {
          released++;
        });
        return { client: pair.client, finished };
      },
      async enqueue(text) {
        await enqueueInstruction(runtime, sessionId, workspaceId, active.channel, text);
      },
      renew() {
        sessionId = randomUUID();
        return sessionId;
      },
      useModel() {
        throw new Error('外部会话的执行引擎已固定，请新建会话选择其他引擎。');
      },
      async listWorkspaces() {
        return [workspaceId];
      },
      async useWorkspace() {
        throw new Error('外部会话的项目目录已固定，请新建会话选择其他目录。');
      },
      dispose() {
        void close().catch(reportCleanupError);
      },
      close,
    };
  } catch (error) {
    try {
      await openedRuntime?.close();
    } catch (failure) {
      reportCleanupError(failure);
    } finally {
      context.dispose();
    }
    throw error;
  }
}

async function withActiveChannel<T>(
  active: { channel?: RunChannel },
  channel: RunChannel,
  action: () => Promise<T>,
): Promise<T> {
  active.channel = channel;
  try {
    return await action();
  } finally {
    if (active.channel === channel) {
      delete active.channel;
    }
  }
}

async function enqueueInstruction(
  runtime: ReturnType<typeof createCliExternalRuntime>,
  sessionId: string,
  workspaceId: string,
  channel: RunChannel | undefined,
  text: string,
): Promise<void> {
  if (channel === undefined) {
    throw new Error('当前轮次已结束，请直接发送下一条指令。');
  }
  if (text.trimStart().startsWith('/')) {
    throw new Error('请先停止当前轮次或等待执行结束，再使用会话命令。');
  }
  await runtime.submit(
    sessionId,
    workspaceId,
    text,
    inputTaskAuthorizer(respondersOf(channel).ask, channel.signal),
    channel.signal,
  );
}

async function executeTurn(
  runtime: ReturnType<typeof createCliExternalRuntime>,
  sessionId: string,
  workspaceId: string,
  spec: TurnSpec,
  channel: RunChannel,
  options: ExternalSessionOptions,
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
        messageId: spec.runId,
      });
    }
  });
  const unwork = runtime.emitWork(sessionId, workspaceId, channel.emit);
  const unhandoff = runtime.useHandoffAuthorizer(
    sessionId,
    workspaceId,
    inputTaskAuthorizer(respondersOf(channel).ask, channel.signal),
  );
  const authorize =
    options.authorizeTask === true
      ? async (request: Parameters<ReturnType<typeof inputTaskAuthorizer>>[0]) => {
          options.showAuthorization(externalAuthorizationRequest(request).prompt);
          return !channel.signal.aborted;
        }
      : inputTaskAuthorizer(respondersOf(channel).ask, channel.signal);
  let cancelling: Promise<void> | undefined;
  let cancellationFailed = false;
  const cancel = () => {
    cancelling ??= readExternalBinding(runtime.manager.options.docs, sessionId, {
      userId: runtime.manager.options.userId,
      workspaceId,
    })
      .then(async (binding) => {
        const tasks = await runtime.manager.repository.list(sessionId, workspaceId);
        await Promise.all(
          tasks
            .filter(
              (task) =>
                task.id === binding?.taskId ||
                ['running', 'queued', 'awaiting-authorization'].includes(task.status),
            )
            .map((task) => runtime.manager.cancel(task.id, sessionId, workspaceId)),
        );
      })
      .catch((error) => {
        cancellationFailed = true;
        reportCleanupError(error);
      });
  };
  channel.signal.addEventListener('abort', cancel, { once: true });
  try {
    const task = await runtime.submit(
      sessionId,
      workspaceId,
      spec.prompt,
      authorize,
      channel.signal,
    );
    let result = await runtime.manager.wait(task.id, sessionId, channel.signal);
    await waitExternalConversation(runtime.manager, sessionId, workspaceId, channel.signal);
    if (channel.signal.aborted) {
      await cancelling;
      if (cancellationFailed) {
        await runtime.close().catch(reportCleanupError);
      } else {
        result = await runtime.manager.wait(task.id, sessionId);
      }
    }
    channel.emit({ type: 'message.end', channel: 'answer', messageId: spec.runId });
    return {
      status: runStatus(result.status),
      usage: NO_USAGE,
      ...(result.error === undefined
        ? {}
        : { error: { code: 'EXTERNAL_AGENT_FAILED', message: result.error } }),
    };
  } finally {
    await cancelling;
    unlisten();
    unwork();
    unhandoff();
    channel.signal.removeEventListener('abort', cancel);
  }
}

function reportCleanupError(error: unknown): void {
  process.stderr.write(`外部会话清理失败：${String(error)}\n`);
}

async function resolveBinding(
  runtime: ReturnType<typeof createCliExternalRuntime>,
  options: ExternalSessionOptions,
  sessionId: string,
  workspaceId: string,
) {
  let binding = await readExternalBinding(runtime.manager.options.docs, sessionId, {
    userId: runtime.manager.options.userId,
    workspaceId,
  });
  if (binding !== undefined) {
    if (
      (options.agent !== undefined && options.agent !== binding.agent) ||
      (options.project !== undefined && (await realpath(options.project)) !== binding.project)
    ) {
      throw new Error('恢复会话时不能替换原执行引擎或项目目录。');
    }
  } else {
    if (options.agent === undefined || options.project === undefined) {
      throw new Error('新建外部会话需要 --agent 和 --project。');
    }
    const session = await runtime.openSession(workspaceId, sessionId);
    if ((await session.log.records()).length > 0) {
      throw new Error('已有原生会话不能切换执行引擎，请创建新会话。');
    }
    const project = await realpath(options.project);
    if (!(await stat(project)).isDirectory()) {
      throw new Error('项目路径必须是目录。');
    }
    const profile = (await runtime.profiles()).find(
      (item) => item.id === options.agent && item.enabled,
    );
    if (profile === undefined) {
      throw new Error('指定的 Agent 运行时不存在或已停用。');
    }
    binding = {
      userId: runtime.manager.options.userId,
      engine: 'external',
      agent: profile.id,
      project,
      sessionId,
      workspaceId,
    };
    await bindExternalSession(runtime.manager.options.docs, binding);
  }
  return binding;
}

function runStatus(status: string) {
  if (status === 'completed') {
    return 'ok' as const;
  }
  return status === 'failed' ? ('error' as const) : ('interrupted' as const);
}

function newSessionBinding(
  selected: import('@topos/plugin-external-agent').ExternalSessionBinding,
  sessionId: string,
) {
  const binding = { ...selected, sessionId };
  delete binding.taskId;
  return binding;
}
