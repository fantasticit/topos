import type { HostBridge } from './host-bridge.js';

export type PersistentMemoryScope = 'user' | 'workspace';
export type MemoryRecall = 'always' | 'relevant';

export interface EditableMemoryRecord {
  readonly id: string;
  readonly revision: number;
  readonly scope: PersistentMemoryScope;
  readonly recall: MemoryRecall;
  readonly text: string;
  readonly tags: readonly string[];
  readonly source: 'model' | 'user' | 'organizer';
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface MemoryProposalView {
  readonly id: string;
  readonly operation: 'add' | 'update' | 'remove';
  readonly reason: string;
  readonly status: 'pending' | 'accepted' | 'rejected' | 'stale';
  readonly suggested?: {
    readonly scope?: PersistentMemoryScope | undefined;
    readonly recall?: MemoryRecall | undefined;
    readonly text?: string | undefined;
    readonly tags?: readonly string[] | undefined;
  };
  readonly target?: {
    readonly id: string;
    readonly scope: PersistentMemoryScope;
    readonly expectedRevision: number;
  };
}

export interface MemoryProposalSummary {
  readonly operation: MemoryProposalView['operation'];
  readonly targetId: string;
  readonly text?: string | undefined;
  readonly tags: readonly string[];
}

/** 候选的操作由结构化字段决定；正文缺席不等于删除。 */
export function memoryProposalSummaryOf(proposal: MemoryProposalView): MemoryProposalSummary {
  switch (proposal.operation) {
    case 'add':
      return {
        operation: 'add',
        targetId: '',
        ...(proposal.suggested?.text === undefined ? {} : { text: proposal.suggested.text }),
        tags: proposal.suggested?.tags ?? [],
      };
    case 'update':
      return {
        operation: 'update',
        targetId: proposal.target?.id ?? '',
        ...(proposal.suggested?.text === undefined ? {} : { text: proposal.suggested.text }),
        tags: proposal.suggested?.tags ?? [],
      };
    case 'remove':
      return { operation: 'remove', targetId: proposal.target?.id ?? '', tags: [] };
  }
}

export interface MemoryRevisionView {
  readonly operation: 'add' | 'update' | 'remove';
  readonly record: EditableMemoryRecord;
  readonly at: number;
}

export interface MemoryHistoryProblemView {
  readonly scope: 'user' | 'workspace' | 'session' | 'run';
  readonly key: string;
  readonly code: 'corrupt-record' | 'unsupported-version';
  readonly message: string;
}

export interface MemoryHistoryView {
  readonly revisions: readonly MemoryRevisionView[];
  readonly problems: readonly MemoryHistoryProblemView[];
}

export interface MemorySnapshot {
  readonly user: readonly EditableMemoryRecord[];
  readonly workspace: readonly EditableMemoryRecord[] | null;
  readonly proposals: readonly MemoryProposalView[];
  readonly proposalProblems: readonly MemoryProposalProblemView[];
  readonly proposalFormationEnabled: boolean;
}

export interface MemoryProposalProblemView {
  readonly key: string;
  readonly code: 'corrupt-record' | 'unsupported-version';
  readonly message: string;
}

function malformedReply(): Error {
  return new Error(
    '后台服务返回的记忆数据格式无法识别。本页无法呈现，请重启应用；若仍未恢复，请更新到最新版本。',
  );
}

function recordOf(value: unknown): EditableMemoryRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw malformedReply();
  }
  const body = value as Record<string, unknown>;
  const valid =
    typeof body.id === 'string' &&
    Number.isInteger(body.revision) &&
    (body.scope === 'user' || body.scope === 'workspace') &&
    (body.recall === 'always' || body.recall === 'relevant') &&
    typeof body.text === 'string' &&
    Array.isArray(body.tags) &&
    body.tags.every((tag) => typeof tag === 'string') &&
    (body.source === 'model' || body.source === 'user' || body.source === 'organizer') &&
    typeof body.createdAt === 'number' &&
    typeof body.updatedAt === 'number';
  if (!valid) {
    throw malformedReply();
  }
  return body as unknown as EditableMemoryRecord;
}

function recordsOf(value: unknown): readonly EditableMemoryRecord[] {
  if (!Array.isArray(value)) {
    throw malformedReply();
  }
  return value.map(recordOf);
}

function proposalsOf(value: unknown): {
  readonly proposals: readonly MemoryProposalView[];
  readonly problems: readonly MemoryProposalProblemView[];
} {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw malformedReply();
  }
  const body = value as { readonly proposals?: unknown; readonly problems?: unknown };
  if (!Array.isArray(body.proposals) || !Array.isArray(body.problems)) {
    throw malformedReply();
  }
  const proposals = body.proposals.map((entry) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw malformedReply();
    }
    const proposal = entry as MemoryProposalView;
    if (typeof proposal.id !== 'string' || typeof proposal.reason !== 'string') {
      throw malformedReply();
    }
    return proposal;
  });
  const problems = body.problems.map((entry) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw malformedReply();
    }
    const problem = entry as MemoryProposalProblemView;
    if (
      typeof problem.key !== 'string' ||
      typeof problem.message !== 'string' ||
      (problem.code !== 'corrupt-record' && problem.code !== 'unsupported-version')
    ) {
      throw malformedReply();
    }
    return problem;
  });
  return { proposals, problems };
}

function workspaceParam(workspaceId: string): { workspaceId?: string } {
  return workspaceId === '' ? {} : { workspaceId };
}

export async function readMemorySnapshot(
  bridge: HostBridge,
  workspaceId: string,
): Promise<MemorySnapshot> {
  const user = bridge
    .call('memory.list', { scope: 'user', ...workspaceParam(workspaceId) })
    .then(recordsOf);
  const workspace =
    workspaceId === ''
      ? Promise.resolve(null)
      : bridge.call('memory.list', { scope: 'workspace', workspaceId }).then(recordsOf);
  const proposals =
    workspaceId === ''
      ? Promise.resolve({ proposals: [], problems: [] })
      : bridge.call('memory.proposals.list', { workspaceId, status: 'pending' }).then(proposalsOf);
  const settings = bridge.call('desktop.settings');
  const [userRecords, workspaceRecords, proposalRecords, desktopSettings] = await Promise.all([
    user,
    workspace,
    proposals,
    settings,
  ]);
  return {
    user: userRecords,
    workspace: workspaceRecords,
    proposals: proposalRecords.proposals,
    proposalProblems: proposalRecords.problems,
    proposalFormationEnabled:
      typeof desktopSettings === 'object' &&
      desktopSettings !== null &&
      (desktopSettings as { memoryProposals?: unknown }).memoryProposals === true,
  };
}

export async function createMemory(
  bridge: HostBridge,
  workspaceId: string,
  draft: {
    readonly scope: PersistentMemoryScope;
    readonly recall: MemoryRecall;
    readonly text: string;
    readonly tags: readonly string[];
  },
): Promise<EditableMemoryRecord> {
  return recordOf(await bridge.call('memory.create', { ...draft, ...workspaceParam(workspaceId) }));
}

export async function updateMemory(
  bridge: HostBridge,
  workspaceId: string,
  draft: Pick<EditableMemoryRecord, 'id' | 'revision' | 'scope' | 'recall' | 'text' | 'tags'>,
): Promise<EditableMemoryRecord> {
  const { revision, ...rest } = draft;
  return recordOf(
    await bridge.call('memory.update', {
      ...rest,
      expectedRevision: revision,
      ...workspaceParam(workspaceId),
    }),
  );
}

export async function removeMemory(
  bridge: HostBridge,
  workspaceId: string,
  record: Pick<EditableMemoryRecord, 'id' | 'revision' | 'scope'>,
): Promise<void> {
  await bridge.call('memory.remove', {
    id: record.id,
    expectedRevision: record.revision,
    scope: record.scope,
    ...workspaceParam(workspaceId),
  });
}

export async function readMemoryHistory(
  bridge: HostBridge,
  workspaceId: string,
  record: Pick<EditableMemoryRecord, 'id' | 'scope'>,
): Promise<MemoryHistoryView> {
  const value = await bridge.call('memory.history', {
    ...record,
    ...workspaceParam(workspaceId),
  });
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw malformedReply();
  }
  const body = value as { readonly revisions?: unknown; readonly problems?: unknown };
  if (!Array.isArray(body.revisions) || !Array.isArray(body.problems)) {
    throw malformedReply();
  }
  const problems = body.problems.map((entry) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw malformedReply();
    }
    const problem = entry as MemoryHistoryProblemView;
    if (
      !['user', 'workspace', 'session', 'run'].includes(problem.scope) ||
      typeof problem.key !== 'string' ||
      typeof problem.message !== 'string' ||
      (problem.code !== 'corrupt-record' && problem.code !== 'unsupported-version')
    ) {
      throw malformedReply();
    }
    return problem;
  });
  return { revisions: body.revisions as readonly MemoryRevisionView[], problems };
}

export async function reviewMemoryProposal(
  bridge: HostBridge,
  workspaceId: string,
  id: string,
  decision: 'accept' | 'reject',
): Promise<void> {
  await bridge.call(`memory.proposals.${decision}`, { id, workspaceId });
}

export async function setMemoryProposalFormation(
  bridge: HostBridge,
  enabled: boolean,
): Promise<void> {
  await bridge.call('desktop.remember-memory-proposals', { enabled });
}
