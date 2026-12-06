import type { BlobRef, DocStore } from '@topos/core';
import type { WorkItem, WorkStore } from '@topos/plugin-work';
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
  readonly chain?: { readonly rootId: string; readonly depth: number };
  readonly inputId?: string;
  readonly id: string;
  /** 用户原文；缺席表示与 `text` 相同。执行只读取已经展开引用的 `text`。 */
  readonly sourceText?: string;
  readonly queueEdited?: true;
  readonly text: string;
  readonly workId: string;
  /** 创建时的完整 Work 身份；其中 attempt/lifecycle 缺席也是必须保留的前态。 */
  readonly workItem?: WorkItem;
  readonly at: number;
  /**
   * 平台为这一句收齐的上下文片段（各插件贡献，正文原样）。随这一轮的投递包送给引擎，不进系统
   * 指令、不参与原生会话的续接判定。
   */
  readonly context?: readonly ExternalContextFragment[];
}

export interface ExternalContextFragment {
  readonly label: string;
  readonly text: string;
}
export interface ExternalTurnSummary {
  readonly directory?: ExecutionDirectory;
  readonly generation?: number;
  readonly providerSessionId?: string;
  readonly contextPacket?: Omit<import('./context-packet.js').ContextPacket, 'prompt'> & {
    readonly omittedCount?: number;
  };
  readonly delivery?: import('./task-input.js').DeliveryReceipt;
  readonly observation?: import('./observation.js').ExternalAgentObservation;
  readonly id: string;
  readonly text: string;
  readonly at: number;
  readonly input: BlobRef;
  readonly status: ExternalTaskStatus;
  readonly usage?: import('./ports.js').ProviderUsage;
  readonly finishedAt?: number;
}
export interface ExternalTask {
  readonly previousDirectory?: ExecutionDirectory;
  readonly lastInstruction?: Pick<
    TaskInstruction,
    'id' | 'text' | 'at' | 'inputId' | 'queueEdited'
  >;
  /** 上一句的接收结果无法确认：明确恢复之前不再送新指令。 */
  readonly deliveryBlocked?: boolean;
  readonly contextDelivery?: import('./context-packet.js').ContextDeliveryState;
  readonly observation?: import('./observation.js').ExternalAgentObservation;
  readonly settlements?: readonly {
    readonly instruction: TaskInstruction;
    readonly status: 'failed' | 'cancelled';
    /** 已启动轮次必须保留原执行世代；排队中从未启动的指令没有这一项。 */
    readonly attempt?: WorkItem;
  }[];
  readonly turns?: readonly ExternalTurnSummary[];
  readonly lastSubmittedAt?: number;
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
  /** 当前已认领指令对应的完整 Work 执行身份，供崩溃恢复结算原世代。 */
  readonly workAttempt?: WorkItem;
  readonly providerSessionId?: string;
  readonly error?: string;
  /** 最近一轮失败的结构化类别（与 `error` 并存）；任务卡据此选已批准的恢复提示。 */
  readonly failureCause?: import('./failure-cause.js').FailureCause;
  readonly ownerPid?: number;
  readonly lifecycleId?: string;
  readonly result?: BlobRef;
  /**
   * 这条会话召唤的人格（平台随引擎选择交来，名字与正文原样）。正文作为执行方的附加系统指令；
   * 变了就作废原生会话、下一轮新建并重建上下文（见 `engine-task.ts` 的 `retargetEnginePersona`）。
   */
  readonly persona?: ExternalPersona;
}

export interface ExternalPersona {
  readonly name: string;
  readonly instructions: string;
}
export interface TaskEvent {
  readonly directory?: ExecutionDirectory;
  readonly kind: 'input' | 'submitted' | 'provider' | 'state' | 'authorization' | 'result';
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
  /** 这条任务的执行方经平台申请越界权限的端口；只有被认领的引擎会话才给（见 `ProviderTurn.permission`）。 */
  readonly permissionFor?: (
    task: ExternalTask,
  ) => import('./ports.js').ProviderPermissionPort | undefined;
  /**
   * 这条任务这一轮的工具端口（见 `ProviderTurn.tools`）；只有被认领的引擎会话才给。`turn` 是这一轮的
   * 指令标识，与工具帧的轮次前缀相同。
   */
  readonly toolsFor?: (
    task: ExternalTask,
    turn: string,
  ) => import('./ports.js').ProviderToolsPort | undefined;
  /** 这条任务这一轮的插话入口（见 `ProviderTurn.steer`）；只有被认领的引擎会话才给。 */
  readonly steerFor?: (task: ExternalTask) => import('./ports.js').ProviderSteerPort | undefined;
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
  /** 用量上限登记（用户运行时给；命令行等组合根不给即不登记）。 */
  readonly usageLimits?: {
    record(engineId: string, resetsAt: number | undefined): void;
    succeeded(engineId: string): void;
  };
  /** 原生会话无法续接时，每轮真正执行时用当前对话重建上下文，不复用入队时的旧快照。 */
  readonly contextPacket?: (
    task: ExternalTask,
    text: string,
    continuity: import('./context-packet.js').SessionContinuity,
  ) => Promise<import('./context-packet.js').ContextPacket>;
  readonly audit: (
    task: ExternalTask,
    action: string,
    outcome: 'approved' | 'denied' | 'succeeded' | 'failed',
  ) => Promise<void>;
}
export interface DispatchExternalTask {
  readonly chain?: TaskInstruction['chain'];
  /**
   * 这一位在本机能做到什么份上（见 `ports.ts` 的 `ExternalAccess`）。与 `permission`（用户点没点过
   * 同意）是两件事：这一格答「跑起来之后能做什么」。引擎会话按档位显式给出。
   */
  readonly access?: ExternalAccess;
  readonly inputId?: string;
  readonly ownerSessionId: string;
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly profile: AgentProfile;
  readonly project: string;
  /** 直接在 `project` 里执行，不建隔离目录（见 `ExecutionDirectory.inPlace`）。 */
  readonly inPlace?: true;
  readonly text: string;
  /** 见 {@link ExternalTask.persona}。 */
  readonly persona?: ExternalPersona;
  /** 首句的上下文片段，见 {@link TaskInstruction.context}。 */
  readonly context?: readonly ExternalContextFragment[];
}
