import { randomUUID } from 'node:crypto';
import type { ToposHost } from './host.js';
import type { QueuedInput, HostSession } from './types.js';
import { readSessionLog } from './session-logs.js';
const submissions = new WeakMap<object, Map<string, Promise<unknown>>>();

/** 队列阶段同进程合并，运行开始后以会话日志中的输入标识为持久判据。 */
export async function submitOnce<T>(
  owner: object,
  sessionId: string,
  inputId: string,
  read: () => Promise<readonly { value: { type: string; inputId?: string } }[]>,
  submit: () => Promise<T>,
  existing: () => T,
): Promise<T> {
  let entries = submissions.get(owner);
  if (entries === undefined) {
    entries = new Map();
    submissions.set(owner, entries);
  }
  const key = JSON.stringify([sessionId, inputId]);
  const pending = entries.get(key);
  if (pending !== undefined) {
    return pending as Promise<T>;
  }
  const result = (async () => {
    if (
      (await read()).some(({ value }) => value.type === 'user.message' && value.inputId === inputId)
    ) {
      return existing();
    }
    return submit();
  })();
  entries.set(key, result);
  try {
    return await result;
  } catch (error) {
    entries.delete(key);
    throw error;
  }
}

export async function submitUserInput(
  host: ToposHost,
  sessionId: string,
  input: Omit<QueuedInput, 'id' | 'at'>,
  dispatch: (input: QueuedInput) => Promise<HostSession>,
): Promise<HostSession> {
  const submit = () => dispatch({ ...input, id: input.inputId ?? randomUUID(), at: Date.now() });
  if (input.inputId === undefined) {
    return submit();
  }
  return submitOnce(
    host,
    sessionId,
    input.inputId,
    () => readSessionLog(host, host.sessions.require(sessionId).workspaceId, sessionId),
    submit,
    () => host.sessions.require(sessionId),
  );
}
