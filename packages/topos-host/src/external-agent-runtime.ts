import { isProcessAlive } from './process-alive.js';
import { handoffAuthorizer } from './external-handoff-approval.js';
import { randomUUID } from 'node:crypto';
import { openSessionContext, type AgentEvent } from '@topos/core';
import { createServerJournal, type ServerJournal } from '@topos/core/protocol';
import {
  externalAuditEvent,
  externalMessageEvent,
  recordExternalCheck,
  type ConversationCommand,
  type ExternalHostFacade,
  type ExternalRuntimePlatformPort,
  type ExternalTask,
  type ProviderEvent,
} from '@topos/plugin-external-agent';
import type { ExternalOwnedRuntimeOptions } from '@topos/plugin-external-agent/node';
import type { ToposHost } from './host.js';
import { setExternalQueue } from './external-agent-queue.js';
import {
  emitConversationTask,
  emitConversationFrame,
  abortConversationSubmissions,
} from './external-conversation.js';
import { createExternalPresentation } from './external-presentation.js';
import { createPluginProcessScope } from './plugin-process-scope.js';

const runtimes = new WeakMap<ToposHost, ExternalHostFacade>();

export function externalRuntimeIfOpen(host: ToposHost): ExternalHostFacade | undefined {
  return runtimes.get(host);
}

export function externalRuntimeFor(host: ToposHost) {
  const runtime = externalRuntimeIfOpen(host);
  if (runtime === undefined) {
    throw new Error('插件运行时的 user lifecycle 尚未激活。');
  }
  return runtime;
}
export async function closeExternalRuntime(host: ToposHost): Promise<void> {
  const { closeHostPluginDataScopes } = await import('./plugin-data-scopes.js');
  await closeHostPluginDataScopes(host);
}

export function externalRuntimePlatformPort(host: ToposHost): ExternalRuntimePlatformPort {
  return Object.freeze({
    open: () => externalRuntimeOptions(host),
    publish(runtime: ExternalHostFacade) {
      runtimes.set(host, runtime);
      return () => {
        if (runtimes.get(host) === runtime) {
          runtimes.delete(host);
        }
      };
    },
  });
}

function externalRuntimeOptions(host: ToposHost): ExternalOwnedRuntimeOptions {
  const workJournals = new Map<string, ServerJournal>();
  const taskJournals = new Map<string, ServerJournal>();
  const openSession = async (workspaceId: string, sessionId: string) =>
    openSessionContext(await host.workspaceOf(workspaceId), { sessionId });
  const presentation = createExternalPresentation({
    openSession,
    emit: (task, event) => emitConversationFrame(host, task, event),
  });
  const processScope =
    host.processSupervisor === undefined
      ? undefined
      : createPluginProcessScope(host.processSupervisor);
  return {
    context: host.process,
    userId: host.userId,
    lifecycleId: host.lifecycleId,
    pid: host.pid,
    env: host.env,
    ...(processScope === undefined
      ? {}
      : { processes: { access: processScope.access, close: () => processScope.close() } }),
    ownerAlive: isProcessAlive,
    openWorkspace: (workspaceId) => host.workspaceOf(workspaceId),
    openSession,
    authorizeHandoff: handoffAuthorizer(host),
    publishedMessage: publishedMessageEmitter(host),
    observeExecution: presentation.observe,
    resultReady: presentation.complete,
    presentationRecovery: presentation,
    emitMonitor: (workspaceId, version) => host.emitExternalMonitor(workspaceId, version),
    emitWork: (task) => workEventSink(host, workJournals, task),
    notify: (task, event) => {
      if (
        task.delivery === 'conversation' &&
        (event?.kind === 'error' || event?.kind === 'terminal')
      ) {
        presentation.failed(task, event);
      }
      emitExternalTask(host, taskJournals, task, event);
    },
    audit: (task, action, outcome) => auditExternalTask(host, task, action, outcome),
    recordAvailability: async (availability, profile) => {
      const saved = await recordExternalCheck(host.process.docs, availability, profile);
      return saved.checks.find((check) => check.profileId === profile.id) ?? availability;
    },
    recoveryFailed: (taskId, error) =>
      process.stderr.write(`外部任务 ${taskId} 的文件与过程恢复未完成：${String(error)}\n`),
    createConversationChild,
    async abortConversations() {
      await abortConversationSubmissions(host);
      workJournals.clear();
      taskJournals.clear();
    },
  };
}

function workEventSink(host: ToposHost, journals: Map<string, ServerJournal>, task: ExternalTask) {
  let journal = journals.get(task.ownerSessionId);
  if (journal === undefined) {
    journal = createServerJournal({ runId: randomUUID() });
    journals.set(task.ownerSessionId, journal);
  }
  const target = journal;
  return (event: AgentEvent) => host.emitFrame(task.ownerSessionId, target.event(event));
}

function publishedMessageEmitter(host: ToposHost) {
  return (task: ExternalTask, message: { id: string; text: string }) =>
    emitConversationFrame(
      host,
      task,
      externalMessageEvent(message.id, task.profile.name, message.text, true, true),
    );
}

async function createConversationChild(request: ConversationCommand): Promise<string> {
  // 内部日志由插件按需打开，不创建或广播另一条用户任务。
  return `${request.ownerSessionId}--external-${randomUUID()}`;
}

function emitExternalTask(
  host: ToposHost,
  journals: Map<string, ServerJournal>,
  task: ExternalTask,
  event?: ProviderEvent,
): void {
  emitTask(host, journals, task, event);
  emitConversationTask(host, task, event);
}

function emitTask(
  host: ToposHost,
  journals: Map<string, ServerJournal>,
  task: ExternalTask,
  event?: ProviderEvent,
): void {
  if (host.sessions.get(task.sessionId)?.workspaceId !== task.workspaceId) {
    return;
  }
  const instructionId = task.current?.id ?? task.id;
  let journal = journals.get(instructionId);
  if (journal === undefined) {
    journal = createServerJournal({ runId: instructionId });
    journals.set(instructionId, journal);
  }
  const emit = (value: AgentEvent) => host.emitFrame(task.sessionId, journal!.event(value));
  if (event?.kind === 'text') {
    emit({ type: 'message.delta', channel: 'answer', text: event.text, messageId: instructionId });
  }
  if (event?.kind === 'terminal') {
    emit({ type: 'message.end', channel: 'answer', messageId: instructionId });
  }
  if (event !== undefined) {
    return;
  }
  setExternalQueue(
    host,
    task.sessionId,
    task.status === 'awaiting-authorization' ? [] : task.queue,
  );
  if (task.status === 'running') {
    host.emitStatus(task.sessionId, 'running');
  } else if (task.status === 'queued') {
    host.emitStatus(task.sessionId, 'queued');
  } else if (task.status !== 'awaiting-authorization') {
    host.emitStatus(task.sessionId, 'idle', task.error, task.status === 'cancelled');
  }
}

async function auditExternalTask(
  host: ToposHost,
  task: ExternalTask,
  action: string,
  outcome: 'approved' | 'denied' | 'succeeded' | 'failed',
) {
  await host.security.noteGovernance(externalAuditEvent(task, action, outcome));
}
