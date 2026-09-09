/** 归档页上的一行。宿主那边的同名类型（`archived-tasks.ts`）是它的来源。 */
export interface ArchivedTaskRow {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly title?: string;
  readonly createdAt?: number;
  readonly archivedAt?: number;
}

/**
 * 一页已归档任务，外加**哪几个工作区读不出来**。
 *
 * 后一位不能省：「读不出来」与「里面一条都没有」是两回事，把前者画成后者，
 * 用户看到的是"我归档的东西不见了"。
 */
export interface ArchivedTaskPage {
  readonly tasks: readonly ArchivedTaskRow[];
  readonly unreadable: readonly string[];
}

export interface ArchivedTaskRef {
  readonly sessionId: string;
  readonly workspaceId: string;
}

/** 一次清空的战果；失败的条数单独报，静默吞掉等于说"都删干净了"。 */
export interface ArchivedPurgeOutcome {
  readonly deleted: number;
  readonly failed: number;
}

/**
 * 归档页要的那四件事。
 *
 * `workspaceId` 在列与清这两条上**可选，缺席即全部工作区**——界面上范围选择器的两档
 * 就是这个可选性，而「全部删除」删的必须正好是此刻列表里的那些。
 */
export interface ArchivedPort {
  readonly list: (workspaceId?: string) => Promise<ArchivedTaskPage>;
  readonly unarchive: (ref: ArchivedTaskRef) => Promise<void>;
  readonly remove: (ref: ArchivedTaskRef) => Promise<void>;
  readonly purge: (workspaceId?: string) => Promise<ArchivedPurgeOutcome>;
}
