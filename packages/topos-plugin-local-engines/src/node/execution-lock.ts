import { createHash, randomUUID } from 'node:crypto';
import type { DocStore } from '@topos/core';
import { isExternalProcessAlive } from './process-alive.js';

function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
function tick(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, 50);
    signal.addEventListener('abort', finish, { once: true });
    if (signal.aborted) {
      finish();
    }
  });
}
/** 只在认领与交还时握 DocStore 写锁；执行期间的排队可立即取消。 */
export async function executionExclusive<T>(
  docs: DocStore,
  identity: string,
  signal: AbortSignal,
  action: () => Promise<T>,
  waitTimeoutMs = Infinity,
): Promise<T> {
  const exclusive = docs.runExclusive?.bind(docs);
  if (exclusive === undefined) {
    throw new Error('执行目录需要跨进程互斥存储。');
  }
  const comparable = process.platform === 'win32' ? identity.toLowerCase() : identity;
  const key = `topos.local-engines/execution-locks/${digest(comparable)}.json`;
  const holder = randomUUID();
  let claimed = false;
  const deadline = Date.now() + waitTimeoutMs;
  try {
    while (!claimed) {
      if (Date.now() >= deadline) {
        throw new Error('等待执行目录超时，请确认其他任务已结束后重试。');
      }
      if (signal.aborted) {
        throw new Error('等待执行目录时已取消。');
      }
      claimed = await exclusive(key, async () => {
        const raw = await docs.read(key);
        const current = raw === null ? undefined : (JSON.parse(raw) as { pid: number });
        if (current !== undefined && isExternalProcessAlive(current.pid)) {
          return false;
        }
        if (signal.aborted) {
          return false;
        }
        await docs.write(key, JSON.stringify({ pid: process.pid, holder }));
        return true;
      });
      if (!claimed) {
        await tick(signal);
      }
    }
    if (signal.aborted) {
      throw new Error('外部执行已取消。');
    }
    return await action();
  } finally {
    if (claimed) {
      await exclusive(key, async () => {
        const raw = await docs.read(key);
        if (raw !== null && (JSON.parse(raw) as { holder: string }).holder === holder) {
          await docs.delete(key);
        }
      });
    }
  }
}
