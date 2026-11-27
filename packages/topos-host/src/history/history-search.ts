import { createHash } from 'node:crypto';
import { listSessionEntries, listWorkspaceIds, isDerivedSessionId } from '@topos/core';
import type { ToposHost } from '../host.js';
import { preferenceDocuments } from '../preference-documents.js';
import { HostError } from '../errors.js';
import { historyRecords, messageRows, type MessageAnchor } from './history-read.js';
import { readTaskHistory } from './history-read.js';
import type { TaskRef } from '../task-metadata.js';
export interface HistorySearchQuery {
  query: string;
  workspaceIds?: string[];
  pageSize?: number;
  cursor?: string;
  semantic?: boolean;
}
interface SearchItem {
  ref: TaskRef;
  anchor: MessageAnchor;
  snippet: string;
  role: string;
}
interface ScanResult {
  items: SearchItem[];
  watermarks: unknown[];
  incompleteWorkspaceIds: string[];
  truncated: boolean;
}
function parseQuery(input: HistorySearchQuery) {
  if (
    typeof input.query !== 'string' ||
    input.query.trim().length === 0 ||
    input.query.length > 1000 ||
    (input.workspaceIds !== undefined &&
      (!Array.isArray(input.workspaceIds) ||
        input.workspaceIds.length > 100 ||
        !input.workspaceIds.every((id) => typeof id === 'string' && id.length <= 200))) ||
    !Number.isSafeInteger(input.pageSize ?? 20) ||
    (input.pageSize ?? 20) < 1 ||
    (input.pageSize ?? 20) > 100
  ) {
    throw new HostError('INVALID_PARAMS', '搜索条件无效。请输入关键词并缩小查询范围。');
  }
  return input.query.trim().toLocaleLowerCase().split(/\s+/u);
}
async function scanWorkspace(
  host: ToposHost,
  workspaceId: string,
  terms: string[],
  result: ScanResult,
  signal?: AbortSignal,
) {
  const workspace = await host.workspaceOf(workspaceId);
  const entries = (await listSessionEntries(workspace)).filter(
    (e) => !isDerivedSessionId(e.sessionId),
  );
  for (const entry of entries.slice(0, 1000)) {
    signal?.throwIfAborted();
    const ref = { workspaceId, sessionId: entry.sessionId };
    const history = await historyRecords(host, ref);
    result.watermarks.push([ref, history.historyRevision]);
    for (const message of messageRows(history.records, history.historyRevision)) {
      if (!terms.every((term) => message.text.toLocaleLowerCase().includes(term))) {
        continue;
      }
      if (result.items.length >= 10000) {
        result.truncated = true;
        break;
      }
      const at = Math.max(0, message.text.toLocaleLowerCase().indexOf(terms[0]!) - 80);
      result.items.push({
        ref,
        anchor: message.anchor,
        snippet: message.text.slice(at, at + 400),
        role: message.role,
      });
    }
    if (result.truncated) {
      break;
    }
  }
  if (entries.length > 1000) {
    result.truncated = true;
  }
}
export async function searchHistory(
  host: ToposHost,
  input: HistorySearchQuery,
  signal?: AbortSignal,
) {
  const terms = parseQuery(input);
  signal?.throwIfAborted();
  const available = await listWorkspaceIds(host.process, host.userId);
  const ids = input.workspaceIds ?? available;
  if (ids.some((id) => !available.includes(id))) {
    throw new HostError(
      'WORKSPACE_NOT_FOUND',
      '搜索范围包含不可访问的工作区。请刷新工作区列表后重试。',
    );
  }
  const result: ScanResult = {
    items: [],
    watermarks: [],
    incompleteWorkspaceIds: [],
    truncated: false,
  };
  for (const id of [...new Set(ids)].sort()) {
    try {
      await scanWorkspace(host, id, terms, result, signal);
    } catch {
      signal?.throwIfAborted();
      result.incompleteWorkspaceIds.push(id);
    }
    if (result.truncated) {
      break;
    }
  }
  signal?.throwIfAborted();
  const generation = createHash('sha256')
    .update(
      JSON.stringify([host.userId, terms, ids, result.watermarks, result.incompleteWorkspaceIds]),
    )
    .digest('hex');
  const offset = cursorOffset(input.cursor, generation);
  const pageSize = input.pageSize ?? 20;
  const items = result.items.slice(offset, offset + pageSize);
  const hasMore = offset + pageSize < result.items.length;
  const coverage = {
    workspaceIds: ids,
    incompleteWorkspaceIds: result.incompleteWorkspaceIds,
    truncated: result.truncated,
    checkedAt: Date.now(),
    mode: 'bounded-scan' as const,
  };
  await preferenceDocuments(host).write(
    'history-search-checkpoint.json',
    JSON.stringify({ generation, coverage }),
  );
  return {
    items,
    generation,
    ownerEpoch: host.lifecycleId,
    coverage,
    hasMore,
    cursor: hasMore
      ? Buffer.from(JSON.stringify({ generation, offset: offset + pageSize })).toString('base64url')
      : null,
    semanticStatus: input.semantic === true ? 'unconnected' : 'disabled',
  };
}
function cursorOffset(raw: string | undefined, generation: string) {
  if (raw === undefined) {
    return 0;
  }
  if (typeof raw !== 'string' || raw.length > 1024) {
    throw new HostError('SEARCH_CURSOR', '搜索游标无效。请重新搜索。');
  }
  let cursor: { generation: string; offset: number };
  try {
    cursor = JSON.parse(Buffer.from(raw, 'base64url').toString()) as typeof cursor;
  } catch {
    throw new HostError('SEARCH_CURSOR', '搜索游标无效。请重新搜索。');
  }
  if (
    cursor.generation !== generation ||
    !Number.isSafeInteger(cursor.offset) ||
    cursor.offset < 0 ||
    cursor.offset > 10000
  ) {
    throw new HostError('SEARCH_STALE', '搜索范围或历史已变化。请重新搜索。');
  }
  return cursor.offset;
}
export async function historyIndexStatus(host: ToposHost) {
  const raw = await preferenceDocuments(host).read('history-search-checkpoint.json');
  return raw === null
    ? { mode: 'bounded-scan', status: 'not-scanned' }
    : { ...JSON.parse(raw), status: 'last-scan', requiresRecheck: true };
}
export async function taskHistoryNavigation(host: ToposHost, ref: TaskRef) {
  const history = await readTaskHistory(host, ref);
  const items: Array<{ anchor: MessageAnchor; questionPreview: string; answerPreview: string }> =
    [];
  for (const message of history.messages) {
    if (message.role === 'user') {
      items.push({
        anchor: message.anchor,
        questionPreview: message.text.slice(0, 200),
        answerPreview: '',
      });
    } else if (items.length > 0) {
      items[items.length - 1]!.answerPreview += message.text.slice(0, 200);
    }
  }
  return {
    historyRevision: history.historyRevision,
    items: items.map((item) => ({ ...item, answerPreview: item.answerPreview.slice(0, 200) })),
  };
}
