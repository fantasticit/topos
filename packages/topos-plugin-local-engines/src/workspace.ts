export interface ExecutionDirectory {
  /** 独立执行目录（本插件不再创建，留作执行链的通用判据）。 */
  readonly isolated?: boolean;
  /**
   * **直接在工作区里执行**（模型优先会话，用户裁决「直接在工作区改」）：`cwd` 就是工作区根，
   * 不建工作树或独立目录。
   */
  readonly inPlace?: true;
  readonly project: string;
  readonly cwd: string;
}

export interface WorkspaceManager {
  prepare(taskId: string, project: string): Promise<ExecutionDirectory>;
  materialize(directory: ExecutionDirectory): Promise<void>;
  exclusive<T>(
    directory: ExecutionDirectory,
    signal: AbortSignal,
    action: () => Promise<T>,
  ): Promise<T>;
}
