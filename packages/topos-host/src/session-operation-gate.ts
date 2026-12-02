import { clearTaskSnooze } from './task-organization.js';
import { openSessionLog } from '@topos/core';
import type { ToposHost } from './host.js';
import { HostError } from './errors.js';
const gates = new WeakMap<ToposHost, Map<string, { tail: Promise<unknown>; count: number }>>();
/** 共享提交准备与历史修改的临界区，防止异步解析期间归档或修订越过新输入。 */
export async function serializeSessionOperation<T>(
  host: ToposHost,
  sessionId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const entries = gates.get(host) ?? new Map();
  gates.set(host, entries);
  let entry = entries.get(sessionId);
  if (entry === undefined) {
    entry = { tail: Promise.resolve(), count: 0 };
    entries.set(sessionId, entry);
  }
  if (entry.count >= 64) {
    throw new HostError('SESSION_OPERATION_BUSY', '当前任务操作较多。请等待在途操作完成后重试。');
  }
  entry.count++;
  const next = entry.tail.catch(() => undefined).then(operation);
  entry.tail = next;
  try {
    return await next;
  } finally {
    entry.count--;
    if (entry.count === 0) {
      entries.delete(sessionId);
    }
  }
}

/** 输入准备串行；派发已预留后，提交仍等待审计与运行结果，后继输入可以进入队列。 */
export function serializeSessionPreparation<T>(
  host: ToposHost,
  sessionId: string,
  operation: (prepared: () => void) => Promise<T>,
): Promise<T> {
  let completion!: Promise<T>;
  return serializeSessionOperation(host, sessionId, async () => {
    let prepared!: () => void;
    const ready = new Promise<void>((resolve) => {
      prepared = resolve;
    });
    completion = Promise.resolve().then(() => operation(prepared));
    // 排队、认领或准备失败可能不进入 driver，同样必须释放临界区。
    await Promise.race([ready, completion.then(() => undefined)]);
  }).then(() => completion);
}

import { submitHostInput, type SubmitInputArgs } from './input-idempotency.js';
import type { HostSession, QueuedInput } from './types.js';
export function submitSessionOperation(
  host: ToposHost,
  args: SubmitInputArgs,
  adopt: (id: string) => Promise<void>,
  dispatch: (
    id: string,
    input: QueuedInput,
    fromQueue: boolean,
    prepared: () => void,
  ) => Promise<HostSession>,
): Promise<HostSession> {
  return serializeSessionPreparation(host, args[0], async (prepared) => {
    await adopt(args[0]);
    const expected = args[10];
    if (expected !== undefined) {
      const workspace = await host.workspaceOf(expected.workspaceId);
      const tail = await openSessionLog({ store: workspace.events, sessionId: args[0] }).lastSeq();
      if (
        host.sessions.get(args[0])?.workspaceId !== expected.workspaceId ||
        tail !== expected.throughSeq
      ) {
        throw new HostError(
          'HISTORY_CONFLICT',
          '任务历史已变化，本次输入尚未提交。请核对当前任务后重试。',
        );
      }
    }
    const session = host.sessions.get(args[0]);
    if (session !== undefined) {
      await clearTaskSnooze(host, { workspaceId: session.workspaceId, sessionId: args[0] });
    }
    const result = await submitHostInput(host, args, (id, input) =>
      dispatch(id, input, false, prepared),
    );
    return result;
  });
}
