import type { DocStore } from '@topos/core';

import { HostError } from './errors.js';
import type { SessionLockRecord } from './types.js';

const LOCK_PREFIX = 'locks/sessions';

function lockKey(sessionId: string): string {
  return `${LOCK_PREFIX}/${sessionId}.json`;
}

export async function readLock(
  docs: DocStore,
  sessionId: string,
): Promise<SessionLockRecord | null> {
  const raw = await docs.read(lockKey(sessionId));
  if (raw === null) {
    return null;
  }
  const parsed = JSON.parse(raw) as SessionLockRecord;
  return parsed;
}

export async function acquireLock(
  docs: DocStore,
  sessionId: string,
  pid: number,
  now: () => Date = () => new Date(),
): Promise<SessionLockRecord> {
  const existing = await readLock(docs, sessionId);
  if (existing !== null) {
    throw new HostError(
      'SESSION_LOCKED',
      `会话 ${sessionId} 正被 ${existing.owner} pid=${existing.pid} 占用。`,
      { rpcCode: -32002 },
    );
  }
  const record: SessionLockRecord = {
    sessionId,
    owner: 'desktop-host',
    pid,
    acquiredAt: now().toISOString(),
  };
  await docs.write(lockKey(sessionId), JSON.stringify(record));
  return record;
}

export async function releaseLock(docs: DocStore, sessionId: string): Promise<void> {
  await docs.delete(lockKey(sessionId));
}
