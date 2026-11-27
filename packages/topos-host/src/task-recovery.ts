import { createHash } from 'node:crypto';
import { listSessionEntries, listWorkspaceIds } from '@topos/core';
import { isDerivedSessionId } from '@topos/core/protocol';
import type { ToposHost } from './host.js';
import type { TaskRef } from './task-metadata.js';
import { historyRecords } from './history/history-read.js';
import { historyKey, assertHistoryIdle } from './history/history-preview.js';
import {
  exclusivePreference,
  preferenceDocuments,
  preferenceError,
} from './preference-documents.js';
import { assertRestartAllowed } from './restart-readiness.js';
import { USER_STOP_REASON } from './session-table.js';
interface RecoveryCandidate {
  ref: TaskRef;
  runId: string;
  revision: number;
  inputId: string | null;
  canContinue: boolean;
  reason: 'interrupted' | 'receipt-unknown';
}
interface RecoveryResult {
  requestId: string;
  ref: TaskRef;
  runId: string;
  inputId: string;
  status: 'dispatching' | 'accepted' | 'unknown';
  revision: number;
}
export async function recoveryCandidate(
  host: ToposHost,
  ref: TaskRef,
): Promise<RecoveryCandidate | null> {
  const { records, historyRevision } = await historyRecords(host, ref);
  const model = [...records].reverse().find((r) => r.value.type === 'run.model');
  if (model?.value.type !== 'run.model') {
    return null;
  }
  const runId = model.value.runId;
  const settled = records.find((r) => r.value.type === 'run.settled' && r.value.runId === runId);
  if (
    settled?.value.type === 'run.settled' &&
    (settled.value.status !== 'interrupted' || settled.value.interruptedBy === USER_STOP_REASON)
  ) {
    return null;
  }
  const live = host.sessions.get(ref.sessionId);
  if (live !== undefined && !['idle', 'error'].includes(live.phase)) {
    return null;
  }
  const input = [...records]
    .reverse()
    .find((r) => r.value.type === 'user.message' && r.seq <= model.seq);
  return {
    ref,
    runId: model.value.runId,
    revision: historyRevision,
    inputId: input?.value.type === 'user.message' ? (input.value.inputId ?? null) : null,
    canContinue: settled !== undefined,
    reason: settled === undefined ? 'receipt-unknown' : 'interrupted',
  };
}
export async function listTaskRecovery(host: ToposHost, signal?: AbortSignal) {
  const items: RecoveryCandidate[] = [];
  const incompleteWorkspaceIds: string[] = [];
  for (const workspaceId of await listWorkspaceIds(host.process, host.userId)) {
    try {
      const entries = await listSessionEntries(await host.workspaceOf(workspaceId));
      for (const entry of entries.filter((e) => !isDerivedSessionId(e.sessionId)).slice(0, 1000)) {
        signal?.throwIfAborted();
        const item = await recoveryCandidate(host, { workspaceId, sessionId: entry.sessionId });
        if (item !== null) {
          items.push(item);
        }
      }
      if (entries.length > 1000) {
        incompleteWorkspaceIds.push(workspaceId);
      }
    } catch {
      signal?.throwIfAborted();
      incompleteWorkspaceIds.push(workspaceId);
    }
  }
  return { ownerEpoch: host.lifecycleId, items, incompleteWorkspaceIds };
}
export async function readTaskRecovery(host: ToposHost, requestId: string) {
  const raw = await preferenceDocuments(host).read(historyKey('task-recoveries', requestId));
  if (raw === null) {
    return null;
  }
  const result = JSON.parse(raw) as RecoveryResult;
  if (result.status === 'accepted') {
    return result;
  }
  const { records } = await historyRecords(host, result.ref);
  const seen = records.some(
    (r) => r.value.type === 'user.message' && r.value.inputId === result.inputId,
  );
  return { ...result, status: seen ? 'accepted' : 'unknown' };
}
export async function continueTaskRecovery(
  host: ToposHost,
  input: {
    ref: TaskRef;
    runId: string;
    expectedRevision: number;
    requestId: string;
    continueAsNew: boolean;
  },
  signal?: AbortSignal,
) {
  const docs = preferenceDocuments(host);
  const key = historyKey('task-recoveries', input.requestId);
  return exclusivePreference(docs, 'task-recovery.lock', async () => {
    const existing = await readTaskRecovery(host, input.requestId);
    if (existing !== null) {
      if (
        JSON.stringify(existing.ref) !== JSON.stringify(input.ref) ||
        existing.runId !== input.runId
      ) {
        throw preferenceError('RECOVERY_CONFLICT');
      }
      return existing;
    }
    assertRestartAllowed(host);
    signal?.throwIfAborted();
    await host.ensureTaskSession(input.ref.sessionId, input.ref.workspaceId);
    assertHistoryIdle(host, input.ref);
    const candidate = await recoveryCandidate(host, input.ref);
    if (
      candidate === null ||
      candidate.runId !== input.runId ||
      candidate.revision !== input.expectedRevision ||
      !candidate.canContinue ||
      !input.continueAsNew
    ) {
      throw preferenceError('RECOVERY_REVIEW_REQUIRED');
    }
    const claim = historyKey(
      'task-recovery-claims',
      JSON.stringify([input.ref, input.runId, input.expectedRevision]),
    );
    if (await docs.exists(claim)) {
      throw preferenceError('RECOVERY_ALREADY_CLAIMED');
    }
    const inputId = `recovery-${createHash('sha256')
      .update(JSON.stringify([host.userId, input.ref, input.requestId]))
      .digest('hex')}`;
    const result: RecoveryResult = {
      requestId: input.requestId,
      ref: input.ref,
      runId: input.runId,
      inputId,
      status: 'dispatching',
      revision: candidate.revision,
    };
    await docs.write(claim, JSON.stringify({ requestId: input.requestId }));
    await docs.write(key, JSON.stringify(result));
    signal?.throwIfAborted();
    try {
      await host.submit(
        input.ref.sessionId,
        '继续处理此前中断的任务。请先核对当前状态，再继续未完成的工作。',
        'read-only',
        undefined,
        undefined,
        inputId,
        undefined,
        undefined,
        undefined,
        undefined,
        { workspaceId: input.ref.workspaceId, throughSeq: candidate.revision },
      );
      const accepted = { ...result, status: 'accepted' as const };
      await docs.write(key, JSON.stringify(accepted));
      return accepted;
    } catch {
      const unknown = { ...result, status: 'unknown' as const };
      await docs.write(key, JSON.stringify(unknown));
      return unknown;
    }
  });
}
