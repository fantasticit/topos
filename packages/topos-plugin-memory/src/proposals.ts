import type { DocKey, DocStore } from '@topos/core';

import {
  MEMORY_RECALL_POLICIES,
  MEMORY_SCOPES,
  PERSISTENT_MEMORY_SCOPES,
  MemoryError,
  type MemoryExtensions,
  type MemoryRecallPolicy,
  type MemoryRepository,
  type PersistentMemoryScope,
} from './types.js';
import { memoryStorageKey } from './storage-key.js';
import type { MemoryMutationCoordinator } from './repository.js';

export const MEMORY_PROPOSAL_OPERATIONS = ['add', 'update', 'remove'] as const;
export type MemoryProposalOperation = (typeof MEMORY_PROPOSAL_OPERATIONS)[number];
export const MEMORY_PROPOSAL_STATUSES = ['pending', 'accepted', 'rejected', 'stale'] as const;
export type MemoryProposalStatus = (typeof MEMORY_PROPOSAL_STATUSES)[number];
export const MEMORY_PROPOSAL_EXTENSION = 'topos.memory.proposal';

export interface MemoryProposalTarget {
  readonly id: string;
  readonly scope: PersistentMemoryScope;
  readonly expectedRevision: number;
}

export interface MemoryProposalSuggestion {
  readonly scope?: PersistentMemoryScope | undefined;
  readonly recall?: MemoryRecallPolicy | undefined;
  readonly text?: string | undefined;
  readonly tags?: readonly string[] | undefined;
}

export interface MemoryProposalSource {
  readonly sessionId: string;
  readonly runId: string;
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly promptVersion: string;
}

export interface MemoryProposal {
  readonly id: string;
  readonly operation: MemoryProposalOperation;
  readonly target?: MemoryProposalTarget | undefined;
  readonly suggested?: MemoryProposalSuggestion | undefined;
  readonly reason: string;
  readonly source: MemoryProposalSource;
  readonly status: MemoryProposalStatus;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly extensions?: MemoryExtensions | undefined;
}

export type MemoryProposalInput = Omit<
  MemoryProposal,
  'id' | 'status' | 'createdAt' | 'updatedAt'
> & {
  /** 后台工作项可提供稳定标识，使崩溃重放不会生成重复候选。 */
  readonly id?: string | undefined;
};

export interface MemoryProposalRepository {
  create(input: MemoryProposalInput, signal?: AbortSignal): Promise<MemoryProposal>;
  get(id: string): Promise<MemoryProposal | null>;
  list(status?: MemoryProposalStatus): Promise<readonly MemoryProposal[]>;
  accept(id: string): Promise<MemoryProposal | null>;
  reject(id: string): Promise<MemoryProposal | null>;
}

export interface MemoryProposalRepositoryOptions {
  readonly docs: Pick<DocStore, 'read' | 'write' | 'list'>;
  readonly repository: MemoryRepository;
  readonly dir: DocKey;
  readonly now?: (() => number) | undefined;
  readonly newId?: (() => string) | undefined;
  readonly coordinator?: MemoryMutationCoordinator | undefined;
}

function invalid(message: string): MemoryError {
  return new MemoryError('invalid-input', message);
}

function proposalKey(dir: DocKey, id: string): DocKey {
  return `${dir}/${memoryStorageKey(id)}.json`;
}

function parseProposal(raw: string, key: DocKey): MemoryProposal {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (cause) {
    throw new MemoryError('corrupt-record', `记忆候选 ${key} 不是合法 JSON。`, { cause });
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new MemoryError('corrupt-record', `记忆候选 ${key} 不是 JSON 对象。`);
  }
  const stored = value as Record<string, unknown>;
  const schemaVersion = stored.schemaVersion ?? 1;
  if (!Number.isInteger(schemaVersion) || (schemaVersion as number) < 1) {
    throw new MemoryError('corrupt-record', `记忆候选 ${key} 的 schemaVersion 无效。`);
  }
  if ((schemaVersion as number) > 1) {
    throw new MemoryError(
      'unsupported-version',
      `记忆候选 ${key} 要求读取版本 ${String(schemaVersion)}；请升级 Topos。`,
    );
  }
  const proposalDocument = { ...stored };
  delete proposalDocument.schemaVersion;
  const proposal = proposalDocument as unknown as MemoryProposal;
  if (
    typeof proposal.id !== 'string' ||
    !MEMORY_PROPOSAL_OPERATIONS.includes(proposal.operation) ||
    !MEMORY_PROPOSAL_STATUSES.includes(proposal.status) ||
    typeof proposal.reason !== 'string'
  ) {
    throw new MemoryError('corrupt-record', `记忆候选 ${key} 缺少必需字段。`);
  }
  try {
    validate(proposal);
  } catch (cause) {
    throw new MemoryError('corrupt-record', `记忆候选 ${key} 包含不可审核的内容。`, {
      cause,
    });
  }
  return proposal;
}

function validate(input: MemoryProposalInput): void {
  if (input.id !== undefined && input.id.trim() === '') {
    throw invalid('候选标识不能为空。');
  }
  if (input.reason.trim() === '') {
    throw invalid('候选理由不能为空。');
  }
  if (input.operation === 'add') {
    if (
      input.suggested?.scope === undefined ||
      input.suggested.text === undefined ||
      input.suggested.text.trim() === ''
    ) {
      throw invalid('新增候选必须包含作用域与非空正文。');
    }
  } else if (input.target === undefined) {
    throw invalid('更新或删除候选必须包含目标标识与预期修订。');
  }
  if (input.suggested?.scope !== undefined && !MEMORY_SCOPES.includes(input.suggested.scope)) {
    throw invalid('候选作用域无效。');
  }
  if (
    input.suggested?.scope !== undefined &&
    !PERSISTENT_MEMORY_SCOPES.includes(input.suggested.scope)
  ) {
    throw invalid('持久候选的作用域只能是 user 或 workspace。');
  }
  if (input.target !== undefined && !PERSISTENT_MEMORY_SCOPES.includes(input.target.scope)) {
    throw invalid('持久候选的目标作用域只能是 user 或 workspace。');
  }
  if (
    input.suggested?.recall !== undefined &&
    !MEMORY_RECALL_POLICIES.includes(input.suggested.recall)
  ) {
    throw invalid('候选召回策略无效。');
  }
}

function sameInput(proposal: MemoryProposal, input: MemoryProposalInput): boolean {
  const stored = {
    operation: proposal.operation,
    target: proposal.target,
    suggested: proposal.suggested,
    reason: proposal.reason,
    source: proposal.source,
    extensions: proposal.extensions,
  };
  const requested = {
    operation: input.operation,
    target: input.target,
    suggested: input.suggested,
    reason: input.reason,
    source: input.source,
    extensions: input.extensions,
  };
  return JSON.stringify(stored) === JSON.stringify(requested);
}

function idFactory(now: () => number, supplied?: () => string): () => string {
  if (supplied !== undefined) {
    return supplied;
  }
  let sequence = 0;
  return () => `proposal-${now().toString(36)}-${(sequence += 1).toString(36)}`;
}

async function activeTarget(repository: MemoryRepository, target: MemoryProposalTarget) {
  return repository.get === undefined
    ? (await repository.list(target.scope)).find((record) => record.id === target.id)
    : ((await repository.get(target.scope, target.id)) ?? undefined);
}

function proposalExtensions(proposal: MemoryProposal, existing: MemoryExtensions = {}) {
  return { ...existing, [MEMORY_PROPOSAL_EXTENSION]: { id: proposal.id } };
}

function appliedBy(
  record: { readonly extensions?: MemoryExtensions | undefined },
  proposal: MemoryProposal,
) {
  const marker = record.extensions?.[MEMORY_PROPOSAL_EXTENSION];
  return (
    typeof marker === 'object' && marker !== null && 'id' in marker && marker.id === proposal.id
  );
}

export function createMemoryProposalRepository(
  options: MemoryProposalRepositoryOptions,
): MemoryProposalRepository {
  return new LocalMemoryProposalRepository(options);
}

class LocalMemoryProposalRepository implements MemoryProposalRepository {
  private readonly now: () => number;
  private readonly newId: () => string;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: MemoryProposalRepositoryOptions) {
    this.now = options.now ?? (() => Date.now());
    this.newId = idFactory(this.now, options.newId);
  }

  private async write(proposal: MemoryProposal): Promise<void> {
    await this.options.docs.write(
      proposalKey(this.options.dir, proposal.id),
      `${JSON.stringify({ schemaVersion: 1, ...proposal }, null, 2)}\n`,
    );
  }

  private mutation<T>(task: () => Promise<T>): Promise<T> {
    const run = (): Promise<T> =>
      this.options.coordinator === undefined
        ? task()
        : this.options.coordinator.runExclusive(this.options.dir, task);
    const next = this.tail.then(run, run);
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async get(id: string): Promise<MemoryProposal | null> {
    const key = proposalKey(this.options.dir, id);
    const raw = await this.options.docs.read(key);
    return raw === null ? null : parseProposal(raw, key);
  }

  private async transition(
    proposal: MemoryProposal,
    status: MemoryProposalStatus,
  ): Promise<MemoryProposal> {
    const updated = { ...proposal, status, updatedAt: this.now() };
    await this.write(updated);
    return updated;
  }

  async create(input: MemoryProposalInput, signal?: AbortSignal): Promise<MemoryProposal> {
    signal?.throwIfAborted();
    return this.mutation(() => this.createPending(input, signal));
  }

  private async createPending(
    input: MemoryProposalInput,
    signal?: AbortSignal,
  ): Promise<MemoryProposal> {
    signal?.throwIfAborted();
    validate(input);
    const id = input.id ?? this.newId();
    const existing = await this.get(id);
    if (existing !== null) {
      if (sameInput(existing, input)) {
        return existing;
      }
      throw invalid(`候选标识 ${id} 已存在且内容不同。`);
    }
    signal?.throwIfAborted();
    const at = this.now();
    const proposal: MemoryProposal = {
      ...input,
      id,
      status: 'pending',
      createdAt: at,
      updatedAt: at,
    };
    signal?.throwIfAborted();
    await this.write(proposal);
    return proposal;
  }

  async list(status?: MemoryProposalStatus): Promise<readonly MemoryProposal[]> {
    const proposals: MemoryProposal[] = [];
    for (const key of await this.options.docs.list(this.options.dir)) {
      if (!key.endsWith('.json')) {
        continue;
      }
      const raw = await this.options.docs.read(key);
      if (raw !== null) {
        const proposal = parseProposal(raw, key);
        if (status === undefined || proposal.status === status) {
          proposals.push(proposal);
        }
      }
    }
    return proposals.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  }

  async accept(id: string): Promise<MemoryProposal | null> {
    return this.mutation(() => this.acceptPending(id));
  }

  private async acceptPending(id: string): Promise<MemoryProposal | null> {
    const proposal = await this.pending(id);
    if (proposal === null) {
      return null;
    }
    const approvedAt = this.now();
    if (await this.wasApplied(proposal)) {
      return this.transition(proposal, 'accepted');
    }
    if (proposal.operation === 'add') {
      await this.acceptAdd(proposal, approvedAt);
      return this.transition(proposal, 'accepted');
    }
    const target = proposal.target as MemoryProposalTarget;
    const current = await activeTarget(this.options.repository, target);
    if (current === undefined || current.revision !== target.expectedRevision) {
      return this.transition(proposal, 'stale');
    }
    try {
      const applied =
        proposal.operation === 'remove'
          ? await this.options.repository.remove(
              target.scope,
              target.id,
              target.expectedRevision,
              undefined,
              {
                provenance: this.provenance(proposal, approvedAt),
                extensions: proposalExtensions(proposal, current.extensions),
              },
            )
          : (await this.options.repository.update(target.scope, target.id, {
              expectedRevision: target.expectedRevision,
              ...(proposal.suggested?.text === undefined ? {} : { text: proposal.suggested.text }),
              ...(proposal.suggested?.recall === undefined
                ? {}
                : { recall: proposal.suggested.recall }),
              ...(proposal.suggested?.tags === undefined ? {} : { tags: proposal.suggested.tags }),
              provenance: this.provenance(proposal, approvedAt),
              extensions: proposalExtensions(proposal, current.extensions),
            })) !== null;
      if (!applied) {
        return this.transition(proposal, 'stale');
      }
    } catch (error) {
      if (error instanceof MemoryError && error.code === 'revision-conflict') {
        return this.transition(proposal, 'stale');
      }
      throw error;
    }
    return this.transition(proposal, 'accepted');
  }

  private async acceptAdd(proposal: MemoryProposal, approvedAt: number): Promise<void> {
    const suggested = proposal.suggested;
    if (suggested?.scope === undefined || suggested.text === undefined) {
      throw new MemoryError('corrupt-record', `新增候选 ${proposal.id} 缺少建议内容。`);
    }
    await this.options.repository.create({
      id: `proposal-${proposal.id}`,
      scope: suggested.scope,
      recall: suggested.recall ?? 'relevant',
      text: suggested.text,
      tags: suggested.tags ?? [],
      source: 'organizer',
      provenance: this.provenance(proposal, approvedAt),
      extensions: proposalExtensions(proposal),
    });
  }

  private async wasApplied(proposal: MemoryProposal): Promise<boolean> {
    if (proposal.operation === 'add') {
      const suggested = proposal.suggested;
      if (suggested?.scope === undefined) {
        return false;
      }
      const record = await activeTarget(this.options.repository, {
        scope: suggested.scope,
        id: `proposal-${proposal.id}`,
        expectedRevision: 1,
      });
      return record !== undefined && appliedBy(record, proposal);
    }
    const target = proposal.target as MemoryProposalTarget;
    const active = await activeTarget(this.options.repository, target);
    if (active !== undefined) {
      return appliedBy(active, proposal);
    }
    const removed = (await this.options.repository.history(target.scope, target.id)).at(-1);
    return removed?.operation === 'remove' && appliedBy(removed.record, proposal);
  }

  private provenance(proposal: MemoryProposal, approvedAt: number) {
    return {
      sessionId: proposal.source.sessionId,
      runId: proposal.source.runId,
      approvedAt,
    };
  }

  private async pending(id: string): Promise<MemoryProposal | null> {
    const proposal = await this.get(id);
    if (proposal !== null && proposal.status !== 'pending') {
      throw invalid(`候选 ${id} 已处于 ${proposal.status} 状态，不能重复审核。`);
    }
    return proposal;
  }

  async reject(id: string): Promise<MemoryProposal | null> {
    return this.mutation(() => this.rejectPending(id));
  }

  private async rejectPending(id: string): Promise<MemoryProposal | null> {
    const proposal = await this.pending(id);
    return proposal === null ? null : this.transition(proposal, 'rejected');
  }
}
