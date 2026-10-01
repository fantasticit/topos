import { externalScopeFor } from './external-agent-scope.js';
import {
  changeExternalQueue,
  readExternalBinding,
  type ExternalQueueAction,
} from '@topos/plugin-external-agent';
import type { ToposHost } from './host.js';
import type { QueuedItem } from './types.js';
import { externalRuntimeFor } from './external-agent-runtime.js';
import { prepareExternalInputReferences } from './external-input-references.js';
import { requiredString, optionalString, optionalStringArray } from './json-rpc.js';

type ExternalQueuedItem = QueuedItem & { readonly sourceText?: string };
const queues = new WeakMap<ToposHost, Map<string, readonly ExternalQueuedItem[]>>();
export function externalQueueOf(host: ToposHost, sessionId: string) {
  return queues.get(host)?.get(sessionId);
}
export function setExternalQueue(
  host: ToposHost,
  sessionId: string,
  items: readonly ExternalQueuedItem[],
) {
  let sessions = queues.get(host);
  if (sessions === undefined) {
    sessions = new Map();
    queues.set(host, sessions);
  }
  sessions.set(sessionId, items);
  host.emitQueue(sessionId);
}
export async function refreshExternalQueue(host: ToposHost, sessionId: string): Promise<void> {
  try {
    await readQueue(host, sessionId);
  } catch (error) {
    await host.security
      .noteGovernance({
        type: 'execution.resolved',
        sessionId,
        actionSummary: 'external-agent.queue.refresh',
        targetSummary: sessionId,
        resourceKind: 'external-agent',
        execution: { status: 'failed' },
        rawInput: { error: String(error) },
      })
      .catch(() => undefined);
  }
}
async function readQueue(host: ToposHost, sessionId: string): Promise<void> {
  const binding = await readExternalBinding(
    host.process.docs,
    sessionId,
    externalScopeFor(host, sessionId),
  );
  if (binding === undefined) {
    return;
  }
  const runtime = externalRuntimeFor(host);
  await runtime.ready;
  const task =
    binding.taskId === undefined
      ? undefined
      : await runtime.manager.repository.get(binding.taskId, sessionId);
  setExternalQueue(host, sessionId, task?.queue ?? []);
}
export async function externalQueueControl(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown | undefined> {
  if (!method.startsWith('session.queue.')) {
    return undefined;
  }
  const sessionId = requiredString(params, 'sessionId');
  const binding = await readExternalBinding(
    host.process.docs,
    sessionId,
    externalScopeFor(host, sessionId),
  );
  if (binding === undefined) {
    return undefined;
  }
  if (binding.taskId === undefined) {
    return { ok: false, reason: 'not-found' };
  }
  const action = method.slice('session.queue.'.length) as ExternalQueueAction;
  if (!['remove', 'update', 'reorder', 'edit.start', 'edit.cancel', 'promote'].includes(action)) {
    throw new Error('不支持此队列操作。');
  }
  const id = optionalString(params, 'id');
  const ids = optionalStringArray(params, 'ids');
  const text = optionalString(params, 'text');
  const prepared =
    action === 'update' && text !== undefined
      ? await prepareQueueEdit(host, sessionId, binding.workspaceId, text)
      : undefined;
  return changeExternalQueue(externalRuntimeFor(host).manager, binding.taskId, sessionId, action, {
    ...(id === undefined ? {} : { id }),
    ...(ids === undefined ? {} : { ids }),
    ...queueTextChange(text, prepared),
  });
}

function queueTextChange(
  text: string | undefined,
  prepared: { readonly deliveredText: string; readonly sourceText: string } | undefined,
): { readonly text?: string; readonly sourceText?: string } {
  if (prepared !== undefined) {
    return { text: prepared.deliveredText, sourceText: prepared.sourceText };
  }
  return text === undefined ? {} : { text };
}

async function prepareQueueEdit(
  host: ToposHost,
  sessionId: string,
  workspaceId: string,
  sourceText: string,
) {
  const owner = await externalRuntimeFor(host).openSession(workspaceId, sessionId);
  const prepared = await prepareExternalInputReferences(
    host,
    owner,
    sessionId,
    sourceText,
    host.userId,
  );
  return { ...prepared, sourceText };
}
