import type { ToposHost } from '../host.js';
import {
  exclusivePreference,
  preferenceDocuments,
  preferenceError,
} from '../preference-documents.js';
import { readHistoryOperation } from './history-commit.js';
import { historyRecords } from './history-read.js';
import { historyKey, assertHistoryIdle } from './history-preview.js';
interface ResendReceipt {
  operationId: string;
  inputId: string;
  modelProfileId: string;
  sandboxMode: 'read-only' | 'workspace-write';
  status: 'dispatching' | 'accepted' | 'unknown';
}
export async function resendHistoryInput(
  host: ToposHost,
  input: {
    operationId: string;
    modelProfileId: string;
    sandboxMode: 'read-only' | 'workspace-write';
  },
) {
  if (!['read-only', 'workspace-write'].includes(input.sandboxMode)) {
    throw preferenceError('INVALID_PARAMS');
  }
  const docs = preferenceDocuments(host);
  const key = historyKey('history-resends', input.operationId);
  const prepared = await exclusivePreference(docs, key, async () => {
    const existing = await docs.read(key);
    if (existing !== null) {
      const receipt = JSON.parse(existing) as ResendReceipt;
      if (
        receipt.modelProfileId !== input.modelProfileId ||
        receipt.sandboxMode !== input.sandboxMode
      ) {
        throw preferenceError('HISTORY_RESEND_CONFLICT');
      }
      return { receipt, send: false };
    }
    const operation = await readHistoryOperation(host, input.operationId);
    if (
      operation?.status !== 'committed' ||
      operation.operation !== 'edit-last' ||
      operation.draft === undefined
    ) {
      throw preferenceError('HISTORY_RESEND_UNAVAILABLE');
    }
    if (operation.draft.attachments.length > 0) {
      throw preferenceError('HISTORY_ATTACHMENTS_REVIEW');
    }
    const history = await historyRecords(host, operation.ref);
    if (history.historyRevision !== operation.historyRevision) {
      throw preferenceError('HISTORY_CONFLICT');
    }
    await host.ensureTaskSession(operation.ref.sessionId, operation.ref.workspaceId);
    assertHistoryIdle(host, operation.ref);
    await host.requireModel(input.modelProfileId);
    const receipt: ResendReceipt = {
      ...input,
      inputId: `history-resend-${input.operationId}`,
      status: 'dispatching',
    };
    await docs.write(key, JSON.stringify(receipt));
    return { receipt, send: true, operation };
  });
  if (!prepared.send) {
    return prepared.receipt.status === 'dispatching'
      ? { ...prepared.receipt, status: 'unknown' as const }
      : prepared.receipt;
  }
  const receipt = prepared.receipt;
  const operation = prepared.operation!;
  try {
    await host.submit(
      operation.ref.sessionId,
      operation.draft!.text,
      input.sandboxMode,
      input.modelProfileId,
      undefined,
      receipt.inputId,
      undefined,
      undefined,
      undefined,
      undefined,
      { workspaceId: operation.ref.workspaceId, throughSeq: operation.historyRevision },
    );
    receipt.status = 'accepted';
  } catch {
    receipt.status = 'unknown';
  }
  await docs.write(key, JSON.stringify(receipt));
  return receipt;
}
export async function cancelHistoryOperation(host: ToposHost, operationId: string) {
  const docs = preferenceDocuments(host);
  return exclusivePreference(docs, 'history-write.lock', async () => {
    const current = await readHistoryOperation(host, operationId);
    if (current === null || current.status !== 'prepared') {
      return current;
    }
    const cancelled = { ...current, status: 'cancelled' as const };
    await docs.write(historyKey('history-operations', operationId), JSON.stringify(cancelled));
    return cancelled;
  });
}
