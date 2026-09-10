import type { BlobRef, DocStore } from '@topos/core';
import type { WorkStore } from '@topos/plugin-work';
import type { AgentProfile, ExternalAccess, ProviderAdapter, ProviderEvent } from './ports.js';
import type { ExecutionDirectory, WorkspaceManager } from './workspace.js';

/** 仅停止当前轮以抢先执行队列，与取消整个任务分开。 */
export const EXTERNAL_QUEUE_PROMOTION = Symbol('external-queue-promotion');

export type ExternalTaskStatus =
  | 'awaiting-authorization'
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted';
export interface TaskInstruction {
  readonly inputId?: string;
  readonly id: string;
  readonly text: string;
  readonly workId: string;
  readonly at: number;
}
export interface ExternalTurnSummary {
  readonly id: string;
  readonly text: string;
  readonly at: number;
  readonly input: BlobRef;
  readonly status: ExternalTaskStatus;
  readonly usage?: import('./ports.js').ProviderUsage;
  readonly finishedAt?: number;
}
export interface ExternalTask {
  readonly settlements?: readonly {
    readonly instruction: TaskInstruction;
    readonly status: 'failed' | 'cancelled';
  }[];
  readonly turns?: readonly ExternalTurnSummary[];
  readonly lastSubmittedAt?: number;
  readonly delivery?: 'conversation';
  readonly userId: string;
  readonly id: string;
  readonly ownerSessionId: string;
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly profile: AgentProfile;
  readonly task: string;
  readonly directory: ExecutionDirectory;
  readonly permission: 'unrestricted-task';
  /**
   * 见 {@link DispatchExternalTask.access}。**存在任务上而不是指令上**：档位是这次任务
   * 的边界，追加的那一句用的是同一档——每条指令各带一份，等于让第二句话可以比第一句更宽。
   */
  readonly access?: ExternalAccess;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
  readonly cancellationVersion?: number;
  readonly status: ExternalTaskStatus;
  readonly queue: readonly TaskInstruction[];
  readonly current?: TaskInstruction;
  readonly providerSessionId?: string;
  readonly error?: string;
  readonly ownerPid?: number;
  readonly lifecycleId?: string;
  readonly result?: BlobRef;
}
export interface TaskEvent {
  readonly kind:
    'input' | 'submitted' | 'provider' | 'state' | 'authorization' | 'result' | 'merge';
  readonly storageFormat?: 'json-event';
  readonly inputId?: string;
  readonly at: number;
  readonly instructionId?: string;
  readonly text?: string;
  readonly data?: unknown;
  readonly blob?: BlobRef;
}
export interface TaskJournal {
  readAll?(task: ExternalTask): Promise<readonly { seq: number; event: TaskEvent }[]>;
  snapshot(taskId: string): Promise<ExternalTask | undefined>;
  append(task: ExternalTask, event: TaskEvent): Promise<void>;
  read(task: ExternalTask, after?: number): Promise<readonly { seq: number; event: TaskEvent }[]>;
  result(text: string): Promise<BlobRef>;
  text(ref: BlobRef): Promise<string>;
}
export interface TaskAuthorization {
  readonly task: ExternalTask;
  readonly fingerprint: string;
  readonly instruction?: string;
}
export type AuthorizeTask = (request: TaskAuthorization) => Promise<boolean>;
export interface ExternalManagerOptions {
  readonly userId: string;
  readonly docs: DocStore;
  readonly journal: TaskJournal;
  readonly workspace: WorkspaceManager;
  readonly adapters: Readonly<Record<AgentProfile['provider'], ProviderAdapter>>;
  readonly lifecycleId: string;
  readonly pid: number;
  readonly ownerAlive: (pid: number) => boolean;
  readonly work: (task: ExternalTask) => Promise<WorkStore>;
  /** 恢复阶段只修复账本，不向尚未载入的会话发布运行帧。 */
  readonly repairWork?: (task: ExternalTask) => Promise<WorkStore>;
  readonly notify: (task: ExternalTask, event?: ProviderEvent) => void;
  readonly resultReady?: (task: ExternalTask) => Promise<void>;
  readonly presentationRecorded?: boolean;
  /** 每轮真正执行时读取当前对话，不能复用入队时的旧快照。 */
  readonly conversationPrompt?: (task: ExternalTask, text: string) => Promise<string>;
  readonly audit: (
    task: ExternalTask,
    action: string,
    outcome: 'approved' | 'denied' | 'succeeded' | 'failed',
  ) => Promise<void>;
}
export interface DispatchExternalTask {
  readonly delivery?: 'conversation';
  /**
   * 这一位在本机能做到什么份上（见 `ports.ts` 的 `ExternalAccess`）。
   *
   * **与 `permission` 是两件事**：那一格答"用户点没点过同意"（`unrestricted-task` 这条
   * 既有的授权标记），这一格答"跑起来之后能做什么"。合成一格就表达不了团队那条路——
   * 派活的是团长（一个模型），而成员的边界由用户事先在 Agent 档案里定死。
   *
   * **不给即最宽档**：`@` 出来的外部 Agent 那条路上用户刚刚亲手授权过那一次，
   * 它此前就是这么跑的。
   */
  readonly access?: ExternalAccess;
  readonly inputId?: string;
  readonly ownerSessionId: string;
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly profile: AgentProfile;
  readonly project: string;
  readonly text: string;
}
