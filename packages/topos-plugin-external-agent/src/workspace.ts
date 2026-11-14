export interface GitBaseline {
  readonly repository: string;
  readonly commonDir: string;
  readonly head: string;
  readonly sourceHead?: string;
  readonly targetBranch?: string;
  readonly relativeProject: string;
  readonly dirtySource: boolean;
  readonly taskBranch: string;
  readonly worktree: string;
}

export interface ExecutionDirectory {
  readonly isolated?: boolean;
  readonly project: string;
  readonly cwd: string;
  readonly git?: GitBaseline;
}

export interface FileDifference {
  readonly path: string;
  readonly status: string;
  readonly binary: boolean;
  readonly bytes: number;
}

export interface DifferencePreview {
  readonly fingerprint: string;
  readonly targetHead?: string;
  readonly targetBranch?: string;
  readonly cleanTarget: boolean;
  readonly availableBranches?: readonly string[];
  readonly detachedTarget?: boolean;
  readonly files: readonly FileDifference[];
  readonly patch: string;
  readonly truncated: boolean;
}

export interface WorkspaceManager {
  isolate?(taskId: string, directory: ExecutionDirectory): Promise<ExecutionDirectory>;
  prepare(taskId: string, project: string, startCommit?: string): Promise<ExecutionDirectory>;
  materialize(directory: ExecutionDirectory): Promise<void>;
  exclusive<T>(
    directory: ExecutionDirectory,
    signal: AbortSignal,
    action: () => Promise<T>,
  ): Promise<T>;
  diff(directory: ExecutionDirectory, targetBranch?: string): Promise<DifferencePreview>;
  merge(
    directory: ExecutionDirectory,
    fingerprint: string,
    targetBranch?: string,
  ): Promise<{ conflict: boolean }>;
}
