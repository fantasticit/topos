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
  /**
   * **直接在工作区里执行**（模型优先会话，用户裁决「直接在工作区改」）：`cwd` 就是工作区根，
   * 不建工作树或独立目录，续作时也不迁过去。
   */
  readonly inPlace?: true;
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
