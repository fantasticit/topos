import type { ToposHost } from './host.js';
import { HostError } from './errors.js';
import { readModelDoc } from './model-doc.js';
import { listAllSessions } from './session-logs.js';
import {
  objectOf,
  onlyKeys,
  revisionOf,
  requireRevision,
  readLocalDocument,
  updateLocalDocument,
} from './local-document.js';

const REMOTE_FILE = 'desktop-remote-draft.json';
const SHARE_FILE = 'desktop-share-drafts.json';
interface RemoteDraft {
  schemaVersion: 1;
  revision: number;
  selectedSourceKeys: string[];
}
interface ShareDraft {
  schemaVersion: 1;
  revision: number;
  workspaceId: string;
  sessionId: string;
  access: 'read-only';
  validityDays: 1 | 7;
  includeResultRefs: string[];
}
interface ShareDocument {
  schemaVersion: 1;
  revision: number;
  drafts: ShareDraft[];
}

export function externalAvailability() {
  return {
    status: 'not-connected' as const,
    reason: 'service-not-configured' as const,
    canSaveLocalDraft: true,
    devices: [],
    sharedTasks: [],
    diagnosticNumber: null,
    anonymousReportingEnabled: false,
  };
}
function stringsOf(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length > 1000 ||
    value.some((entry) => typeof entry !== 'string' || entry === '' || entry.length > 256)
  ) {
    throw new HostError('INVALID_PARAMS', '草稿引用无效。请重新选择范围。');
  }
  return [...new Set(value as string[])];
}
function remoteOf(raw: unknown): RemoteDraft {
  const item = objectOf(raw);
  onlyKeys(item, ['schemaVersion', 'revision', 'selectedSourceKeys']);
  if (item.schemaVersion !== 1) {
    throw new Error('不支持的草稿版本');
  }
  return {
    schemaVersion: 1,
    revision: revisionOf(item.revision),
    selectedSourceKeys: stringsOf(item.selectedSourceKeys),
  };
}
function shareOf(raw: unknown): ShareDraft {
  const item = objectOf(raw);
  onlyKeys(item, [
    'schemaVersion',
    'revision',
    'workspaceId',
    'sessionId',
    'access',
    'validityDays',
    'includeResultRefs',
  ]);
  if (
    item.schemaVersion !== 1 ||
    item.access !== 'read-only' ||
    ![1, 7].includes(item.validityDays as number) ||
    typeof item.workspaceId !== 'string' ||
    item.workspaceId === '' ||
    typeof item.sessionId !== 'string' ||
    item.sessionId === ''
  ) {
    throw new HostError('INVALID_PARAMS', '共享草稿格式无效。请重新选择只读范围。');
  }
  return {
    schemaVersion: 1,
    revision: revisionOf(item.revision),
    workspaceId: item.workspaceId,
    sessionId: item.sessionId,
    access: 'read-only',
    validityDays: item.validityDays as 1 | 7,
    includeResultRefs: stringsOf(item.includeResultRefs),
  };
}
function sharesOf(raw: unknown): ShareDocument {
  const item = objectOf(raw);
  onlyKeys(item, ['schemaVersion', 'revision', 'drafts']);
  if (item.schemaVersion !== 1 || !Array.isArray(item.drafts) || item.drafts.length > 1000) {
    throw new Error('不支持的草稿格式');
  }
  const drafts = item.drafts.map(shareOf);
  if (
    new Set(drafts.map((draft) => JSON.stringify([draft.workspaceId, draft.sessionId]))).size !==
    drafts.length
  ) {
    throw new Error('草稿引用重复');
  }
  return { schemaVersion: 1, revision: revisionOf(item.revision), drafts };
}
const initialRemote = (): RemoteDraft => ({
  schemaVersion: 1,
  revision: 0,
  selectedSourceKeys: [],
});
const initialShares = (): ShareDocument => ({ schemaVersion: 1, revision: 0, drafts: [] });

async function sourceIssues(host: ToposHost, draft: RemoteDraft) {
  const sources = new Set(
    (await readModelDoc(host.process.docs)).channels.map((entry) => entry.id),
  );
  return draft.selectedSourceKeys.filter((key) => !sources.has(key));
}
async function taskAvailable(host: ToposHost, workspaceId: string, sessionId: string) {
  if (
    host.sessions
      .list()
      .some((entry) => entry.workspaceId === workspaceId && entry.sessionId === sessionId)
  ) {
    return true;
  }
  return (await listAllSessions(host)).some(
    (group) => group.workspaceId === workspaceId && group.sessionIds.includes(sessionId),
  );
}
/** 结果引用的 owner 尚未合入；非空集合保守拒绝，不能读插件私有目录猜测。 */
async function validateShare(host: ToposHost, draft: ShareDraft) {
  if (!(await taskAvailable(host, draft.workspaceId, draft.sessionId))) {
    throw new HostError('DRAFT_SCOPE_UNAVAILABLE', '所选任务已不可访问。请重新选择任务。');
  }
  if (draft.includeResultRefs.length > 0) {
    throw new HostError(
      'RESULT_REFERENCE_UNAVAILABLE',
      '结果范围暂不可用。请先保存不包含结果引用的草稿。',
    );
  }
}

export async function readExternalDrafts(host: ToposHost) {
  const remote = await readLocalDocument(host, REMOTE_FILE, remoteOf, initialRemote);
  const shared = await readLocalDocument(host, SHARE_FILE, sharesOf, initialShares);
  const issues = [];
  for (const draft of shared.drafts) {
    if (
      !(await taskAvailable(host, draft.workspaceId, draft.sessionId)) ||
      draft.includeResultRefs.length > 0
    ) {
      issues.push({
        code: 'reference-unavailable',
        workspaceId: draft.workspaceId,
        sessionId: draft.sessionId,
      });
    }
  }
  return {
    availability: externalAvailability(),
    remote,
    shared,
    invalidSourceKeys: await sourceIssues(host, remote),
    issues,
  };
}
export async function saveRemoteDraft(host: ToposHost, raw: Record<string, unknown>) {
  onlyKeys(raw, ['revision', 'selectedSourceKeys']);
  const draft = remoteOf({ ...raw, schemaVersion: 1 });
  return updateLocalDocument(host, REMOTE_FILE, remoteOf, initialRemote, async (current) => {
    requireRevision(current.revision, draft.revision);
    if ((await sourceIssues(host, draft)).length > 0) {
      throw new HostError('DRAFT_SCOPE_UNAVAILABLE', '所选模型来源已不可用。请重新选择来源。');
    }
    return { ...draft, revision: current.revision + 1 };
  });
}
export async function saveTaskShareDraft(host: ToposHost, raw: Record<string, unknown>) {
  onlyKeys(raw, [
    'revision',
    'workspaceId',
    'sessionId',
    'access',
    'validityDays',
    'includeResultRefs',
  ]);
  const draft = shareOf({ ...raw, schemaVersion: 1 });
  return updateLocalDocument(host, SHARE_FILE, sharesOf, initialShares, async (current) => {
    requireRevision(current.revision, draft.revision);
    await validateShare(host, draft);
    const next = { ...draft, revision: current.revision + 1 };
    const drafts = current.drafts.filter(
      (entry) => entry.workspaceId !== draft.workspaceId || entry.sessionId !== draft.sessionId,
    );
    if (drafts.length >= 1000) {
      throw new HostError('DRAFT_LIMIT', '本机草稿数量已达上限。请移除不再需要的草稿后重试。');
    }
    return { schemaVersion: 1 as const, revision: next.revision, drafts: [...drafts, next] };
  });
}
export async function removeTaskShareDraft(host: ToposHost, raw: Record<string, unknown>) {
  onlyKeys(raw, ['revision', 'workspaceId', 'sessionId']);
  const revision = revisionOf(raw.revision);
  if (typeof raw.workspaceId !== 'string' || typeof raw.sessionId !== 'string') {
    throw new HostError('INVALID_PARAMS', '草稿范围无效。请重新读取草稿列表。');
  }
  return updateLocalDocument(host, SHARE_FILE, sharesOf, initialShares, (current) => {
    requireRevision(current.revision, revision);
    return {
      ...current,
      revision: current.revision + 1,
      drafts: current.drafts.filter(
        (entry) => entry.workspaceId !== raw.workspaceId || entry.sessionId !== raw.sessionId,
      ),
    };
  });
}
