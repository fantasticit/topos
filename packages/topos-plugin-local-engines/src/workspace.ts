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
  /**
   * 同一任务的执行跨进程串行（E4）。键是任务标识而不是执行目录：任务背后是同一个原生会话
   * （Codex thread / Claude 会话），两次并发续接会相互踩踏；同一工作区里的不同任务互不相干，
   * 文件层面的并发改动与原生 Codex / Claude 多开时一样由用户自己把握，不再整轮互斥。
   */
  exclusive<T>(taskId: string, signal: AbortSignal, action: () => Promise<T>): Promise<T>;
}
