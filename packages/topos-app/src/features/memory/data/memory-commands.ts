import {
  type EditableMemoryRecord,
  type MemoryHistoryProblemView,
  type MemoryHistoryView,
  type MemoryProposalProblemView,
  type MemoryProposalView,
  type MemoryRecall,
  type MemoryRecordProblemView,
  type MemoryRevisionView,
  type MemorySnapshot,
  type PersistentMemoryScope,
} from '@/features/memory/model/memory-types.js';
import { callPluginControl } from '@/platform/host/plugin-control.js';
import type { HostBridge } from '../../../platform/host/host-bridge.js';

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

function recordProblemOf(value: unknown): MemoryRecordProblemView {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw malformedReply();
  }
  const problem = value as MemoryRecordProblemView;
  const validScope = ['user', 'workspace', 'session', 'run'].includes(problem.scope);
  if (
    !validScope ||
    typeof problem.key !== 'string' ||
    typeof problem.message !== 'string' ||
    (problem.code !== 'corrupt-record' && problem.code !== 'unsupported-version')
  ) {
    throw malformedReply();
  }
  return problem;
}

function recordScanOf(value: unknown): {
  readonly records: readonly EditableMemoryRecord[];
  readonly problems: readonly MemoryRecordProblemView[];
} {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw malformedReply();
  }
  const scan = value as { readonly records?: unknown; readonly problems?: unknown };
  if (!Array.isArray(scan.records) || !Array.isArray(scan.problems)) {
    throw malformedReply();
  }
  return { records: recordsOf(scan.records), problems: scan.problems.map(recordProblemOf) };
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

function proposalFormationOf(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw malformedReply();
  }
  const proposalFormation = (value as { readonly proposalFormation?: unknown }).proposalFormation;
  if (typeof proposalFormation !== 'boolean') {
    throw malformedReply();
  }
  return proposalFormation;
}

export async function readMemorySnapshot(
  bridge: HostBridge,
  workspaceId: string,
): Promise<MemorySnapshot> {
  const user = callPluginControl(bridge, 'memory.list', {
    scope: 'user',
    includeProblems: true,
    ...workspaceParam(workspaceId),
  }).then(recordScanOf);
  const workspace =
    workspaceId === ''
      ? Promise.resolve(null)
      : callPluginControl(bridge, 'memory.list', {
          scope: 'workspace',
          workspaceId,
          includeProblems: true,
        }).then(recordScanOf);
  const proposals =
    workspaceId === ''
      ? Promise.resolve({ proposals: [], problems: [] })
      : callPluginControl(bridge, 'memory.proposals.list', { workspaceId, status: 'pending' }).then(
          proposalsOf,
        );
  const settings = callPluginControl(bridge, 'memory.settings.get').then(proposalFormationOf);
  const [userScan, workspaceScan, proposalRecords, proposalFormationEnabled] = await Promise.all([
    user,
    workspace,
    proposals,
    settings,
  ]);
  return {
    user: userScan.records,
    workspace: workspaceScan?.records ?? null,
    recordProblems: [...userScan.problems, ...(workspaceScan?.problems ?? [])],
    proposals: proposalRecords.proposals,
    proposalProblems: proposalRecords.problems,
    proposalFormationEnabled,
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
  return recordOf(
    await callPluginControl(bridge, 'memory.create', {
      ...draft,
      ...workspaceParam(workspaceId),
    }),
  );
}

export async function updateMemory(
  bridge: HostBridge,
  workspaceId: string,
  draft: Pick<EditableMemoryRecord, 'id' | 'revision' | 'scope' | 'recall' | 'text' | 'tags'>,
): Promise<EditableMemoryRecord> {
  const { revision, ...rest } = draft;
  return recordOf(
    await callPluginControl(bridge, 'memory.update', {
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
  await callPluginControl(bridge, 'memory.remove', {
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
  const value = await callPluginControl(bridge, 'memory.history', {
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
  await callPluginControl(bridge, `memory.proposals.${decision}`, { id, workspaceId });
}

export async function setMemoryProposalFormation(
  bridge: HostBridge,
  enabled: boolean,
): Promise<void> {
  await callPluginControl(bridge, 'memory.settings.update', { proposalFormation: enabled });
}
