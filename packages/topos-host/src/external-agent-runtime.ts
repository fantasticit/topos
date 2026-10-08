import { isProcessAlive } from './process-alive.js';
import { randomUUID } from 'node:crypto';
import { openSessionContext, type AgentEvent } from '@topos/core';
import { createServerJournal, type ServerJournal } from '@topos/core/protocol';
import {
  externalAuditEvent,
  type ExternalHostFacade,
  type ExternalRuntimePlatformPort,
  type ExternalTask,
} from '@topos/plugin-external-agent';
import type { ExternalRuntimeHostOptions } from '@topos/plugin-external-agent/node';
import type { ToposHost } from './host.js';
import { createLegacyExternalProcessScope } from './legacy-external-process-scope.js';

const runtimes = new WeakMap<ToposHost, ExternalHostFacade>();

export function externalRuntimeIfOpen(host: ToposHost): ExternalHostFacade | undefined {
  return runtimes.get(host);
}

export function externalRuntimeFor(host: ToposHost): ExternalHostFacade {
  const runtime = externalRuntimeIfOpen(host);
  if (runtime === undefined) {
    throw new Error('插件运行时的 user lifecycle 尚未激活。');
  }
  return runtime;
}
export function externalRuntimePlatformPort(host: ToposHost): ExternalRuntimePlatformPort {
  return Object.freeze({
    // 呈现与会话输入（相位、提问、停止、队列、交接授权）由插件经平台端口自建，这里只给宿主 I/O。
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

function externalRuntimeOptions(host: ToposHost): ExternalRuntimeHostOptions {
  const workJournals = new Map<string, ServerJournal>();
  const openSession = async (workspaceId: string, sessionId: string) =>
    openSessionContext(await host.workspaceOf(workspaceId), { sessionId });
  const processScope =
    host.processSupervisor === undefined
      ? undefined
      : createLegacyExternalProcessScope(host.processSupervisor);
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
    emitWork: (task) => workEventSink(host, workJournals, task),
    audit: (task, action, outcome) => auditExternalTask(host, task, action, outcome),
    recoveryFailed: (taskId, error) =>
      process.stderr.write(`外部任务 ${taskId} 的文件与过程恢复未完成：${String(error)}\n`),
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

async function auditExternalTask(
  host: ToposHost,
  task: ExternalTask,
  action: string,
  outcome: 'approved' | 'denied' | 'succeeded' | 'failed',
) {
  await host.security.noteGovernance(externalAuditEvent(task, action, outcome));
}
