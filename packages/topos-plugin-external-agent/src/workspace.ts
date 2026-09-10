export interface GitBaseline {
  readonly repository: string;
  readonly commonDir: string;
  readonly head: string;
  readonly targetBranch?: string;
  readonly relativeProject: string;
  readonly dirtySource: boolean;
  readonly taskBranch: string;
  readonly worktree: string;
}

export interface ExecutionDirectory {
  readonly project: string;
  readonly cwd: string;
  readonly git?: GitBaseline;
  readonly unborn?: { readonly repository: string; readonly branch: string };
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
  prepare(taskId: string, project: string): Promise<ExecutionDirectory>;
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
