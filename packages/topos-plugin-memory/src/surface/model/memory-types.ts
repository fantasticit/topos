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
  /** `null` 表示尚未打开工作区，不表示已打开的工作区里没有记忆。 */
  readonly workspace: readonly EditableMemoryRecord[] | null;
  readonly recordProblems: readonly MemoryRecordProblemView[];
  readonly proposals: readonly MemoryProposalView[];
  readonly proposalProblems: readonly MemoryProposalProblemView[];
  readonly proposalFormationEnabled: boolean;
  readonly proposalFormationBlockedReason: string | null;
}

export interface MemoryRecordProblemView {
  readonly scope: 'user' | 'workspace' | 'session' | 'run';
  readonly key: string;
  readonly code: 'corrupt-record' | 'unsupported-version';
  readonly message: string;
}

export interface MemoryProposalProblemView {
  readonly key: string;
  readonly code: 'corrupt-record' | 'unsupported-version';
  readonly message: string;
}
