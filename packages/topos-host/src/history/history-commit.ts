import { serializeSessionOperation } from '../session-operation-gate.js';
import { randomUUID, createHash } from 'node:crypto';
import {
  historyRevisionEvent,
  historyRevisionOf,
  filterHistoryRecords,
  rebaseForkRecords,
  assertForkPresentationBoundary,
} from '@topos/core/session-history';
import type { ToposHost } from '../host.js';
import { requireTaskWorkspace, type TaskRef } from '../task-metadata.js';
import { readTaskTitle } from '../task-title.js';
import { HostError } from '../errors.js';
import { exclusivePreference, preferenceDocuments } from '../preference-documents.js';
import { publishTaskSeed } from '../task-seed.js';
import { pumpQueuedSessions } from '../run-queue.js';
import { historyRecords } from './history-read.js';
import { assertHistoryIdle, historyKey, type HistoryPreview } from './history-preview.js';
export interface HistoryCommit {
  ref: TaskRef;
  previewId: string;
  requestId: string;
  expectedRevision: number;
  restoreFiles?: boolean;
  replacementText?: string;
}
export interface HistoryResult {
  operationId: string;
  status: 'prepared' | 'committed' | 'cancelled';
  ref: TaskRef;
  historyRevision: number;
  newRef?: TaskRef;
  draft?: { text: string; attachments: unknown[] };
  previewId: string;
  requestDigest: string;
  operation: HistoryPreview['operation'];
}
export async function readHistoryOperation(
  host: ToposHost,
  operationId: string,
): Promise<HistoryResult | null> {
  const docs = preferenceDocuments(host);
  const raw = await docs.read(historyKey('history-operations', operationId));
  if (raw === null) {
    return null;
  }
  const result = JSON.parse(raw) as HistoryResult;
  if (result.status !== 'prepared') {
    return result;
  }
  const { records } = await historyRecords(host, result.ref);
  const revision = records.find((r) => historyRevisionOf(r.value)?.operationId === operationId);
  const published =
    result.newRef !== undefined &&
    (await host.process.docs.exists(
      `${
        host.process.layout.session(host.userId, result.newRef.workspaceId, result.newRef.sessionId)
          .dir
      }/task-import.json`,
    ));
  if (revision !== undefined || published) {
    const done = {
      ...result,
      status: 'committed' as const,
      historyRevision: revision?.seq ?? result.historyRevision,
    };
    await docs.write(historyKey('history-operations', operationId), JSON.stringify(done));
    return done;
  }
  return result;
}
function requestDigest(request: HistoryCommit) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        request.ref,
        request.previewId,
        request.expectedRevision,
        request.restoreFiles === true,
        request.replacementText,
      ]),
    )
    .digest('hex');
}
function sameRef(a: TaskRef, b: TaskRef) {
  return a.workspaceId === b.workspaceId && a.sessionId === b.sessionId;
}
async function perform(
  host: ToposHost,
  request: HistoryCommit,
  preview: HistoryPreview,
  prior: HistoryResult | null,
  signal?: AbortSignal,
) {
  const data = await historyRecords(host, request.ref);
  if (data.historyRevision !== request.expectedRevision || preview.expiresAt < Date.now()) {
    throw new HostError('HISTORY_CONFLICT', '任务历史或预览已变化。请重新预览后确认。');
  }
  signal?.throwIfAborted();
  const result: HistoryResult = prior ?? {
    operationId: request.requestId,
    status: 'prepared',
    ref: request.ref,
    historyRevision: data.historyRevision,
    previewId: preview.previewId,
    requestDigest: requestDigest(request),
    operation: preview.operation,
    ...(preview.draft === undefined
      ? {}
      : { draft: { ...preview.draft, text: request.replacementText ?? preview.draft.text } }),
    ...(preview.operation === 'fork'
      ? { newRef: { workspaceId: request.ref.workspaceId, sessionId: randomUUID() } }
      : {}),
  };
  const docs = preferenceDocuments(host);
  await docs.write(historyKey('history-operations', request.requestId), JSON.stringify(result));
  signal?.throwIfAborted();
  if (result.newRef !== undefined) {
    assertForkPresentationBoundary(data.records, preview.boundary);
    const prefix = filterHistoryRecords(data.records).filter(
      (r) => r.seq <= preview.boundary && historyRevisionOf(r.value) === undefined,
    );
    await publishTaskSeed(
      host,
      {
        ...result.newRef,
        importId: request.requestId,
        events: [
          {
            type: 'session.forked',
            parentSessionId: request.ref.sessionId,
            parentSeq: preview.boundary,
            seedCount: prefix.length,
          },
          ...rebaseForkRecords(prefix, 2),
        ],
        evidence: [],
      },
      signal,
    );
  } else {
    await data.log.append([historyRevisionEvent(request.requestId, preview.removedSeqs)]);
  }
  const completed = {
    ...result,
    status: 'committed' as const,
    historyRevision: result.newRef === undefined ? await data.log.lastSeq() : data.historyRevision,
  };
  if (completed.newRef === undefined) {
    const live = host.sessions.get(request.ref.sessionId);
    if (live !== undefined) {
      // 当前日志成为下一次连接的权威前缀；保留旧轮去重桶，拒绝迟到的重复帧。
      live.frames = [];
      live.lastSeq = 0;
      host.sessions.setHistoryBoundary(request.ref.sessionId, completed.historyRevision);
      host.dropJournal(request.ref.sessionId);
    }
  }
  await docs.write(historyKey('history-operations', request.requestId), JSON.stringify(completed));
  host.broadcast({
    type: 'task.history.changed',
    ownerEpoch: host.lifecycleId,
    ref: request.ref,
    historyRevision: completed.historyRevision,
    operationId: request.requestId,
    kind: preview.operation,
    invalidatedSeqs: preview.removedSeqs,
    ...(completed.newRef === undefined ? {} : { derivedRef: completed.newRef }),
  });
  host.emitCatalog('sessions');
  return completed;
}
export async function commitTaskHistory(
  host: ToposHost,
  request: HistoryCommit,
  signal?: AbortSignal,
) {
  if (
    typeof request.requestId !== 'string' ||
    request.requestId.length < 1 ||
    request.requestId.length > 200
  ) {
    throw new HostError('INVALID_PARAMS', '请求标识无效。请重新发起操作。');
  }
  const docs = preferenceDocuments(host);
  return serializeSessionOperation(host, request.ref.sessionId, () =>
    exclusivePreference(docs, 'history-write.lock', async () => {
      const prior = await readHistoryOperation(host, request.requestId);
      if (prior !== null) {
        if (
          !sameRef(prior.ref, request.ref) ||
          prior.previewId !== request.previewId ||
          prior.requestDigest !== requestDigest(request)
        ) {
          throw new HostError('HISTORY_REQUEST_CONFLICT', '该请求已用于其他操作。请刷新操作状态。');
        }
        if (prior.status !== 'prepared') {
          return prior;
        }
      }
      const raw = await docs.read(historyKey('history-previews', request.previewId));
      if (raw === null) {
        throw new HostError('HISTORY_PREVIEW_MISSING', '预览不存在。请重新预览后确认。');
      }
      const preview = JSON.parse(raw) as HistoryPreview;
      if (
        !sameRef(preview.ref, request.ref) ||
        preview.historyRevision !== request.expectedRevision
      ) {
        throw new HostError('HISTORY_SCOPE', '预览与目标任务不一致。请重新选择消息。');
      }
      if (request.restoreFiles === true) {
        throw new HostError(
          'FILE_RESTORE_UNAVAILABLE',
          '文件恢复能力尚不可用。请仅回退对话，或启用文件恢复能力后重新预览。',
        );
      }
      if (
        request.replacementText !== undefined &&
        (preview.operation !== 'edit-last' ||
          typeof request.replacementText !== 'string' ||
          request.replacementText.trim().length === 0 ||
          request.replacementText.length > 32000)
      ) {
        throw new HostError('INVALID_PARAMS', '修改后的内容无效。请核对输入后重试。');
      }
      if (preview.operation === 'fork') {
        return perform(host, request, preview, prior, signal);
      }
      await host.ensureTaskSession(request.ref.sessionId, request.ref.workspaceId);
      assertHistoryIdle(host, request.ref);
      if (!host.sessions.beginDispatch(request.ref.sessionId, request.requestId)) {
        throw new HostError('HISTORY_BUSY', '任务正在接受输入。请等待后重试。');
      }
      try {
        return await perform(host, request, preview, prior, signal);
      } finally {
        host.sessions.releaseDispatch(request.ref.sessionId, request.requestId);
        pumpQueuedSessions(host);
      }
    }),
  );
}
export async function listTaskBranches(host: ToposHost, ref: TaskRef) {
  await historyRecords(host, ref);
  const docs = preferenceDocuments(host);
  const keys = (await docs.list('history-operations')).slice(0, 10000);
  const results = await Promise.all(
    keys.map(async (key) => JSON.parse((await docs.read(key))!) as HistoryResult),
  );
  const links = results.filter((r) => r.status === 'committed' && r.newRef !== undefined);
  const refs = new Map([[JSON.stringify(ref), ref]]);
  for (let pass = 0; pass <= links.length; pass++) {
    let changed = false;
    for (const link of links) {
      if (refs.has(JSON.stringify(link.ref)) || refs.has(JSON.stringify(link.newRef))) {
        for (const r of [link.ref, link.newRef!]) {
          const key = JSON.stringify(r);
          if (!refs.has(key)) {
            refs.set(key, r);
            changed = true;
          }
        }
      }
    }
    if (!changed) {
      break;
    }
  }
  return {
    items: await Promise.all(
      [...refs.values()].map(async (value) => {
        try {
          await requireTaskWorkspace(host, value);
          return { ...value, title: await readTaskTitle(host, value), accessible: true };
        } catch {
          return { ...value, accessible: false };
        }
      }),
    ),
    links: links.filter((r) => refs.has(JSON.stringify(r.ref))),
    truncated: keys.length === 10000,
  };
}
