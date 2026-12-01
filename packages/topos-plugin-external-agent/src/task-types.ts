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
}
export interface ExternalTurnSummary {
  readonly directory?: ExecutionDirectory;
  readonly generation?: number;
  readonly providerSessionId?: string;
  readonly summaryId?: string;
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
/**
 * **这条任务是谁派的。**
 *
 * 缺省（不写）是用户在对话里 `@` 出来的那一次；`'member'` 是团队成员的执行体——
 * 团长派的活，跑在成员的名义下。
 *
 * 这一格只做**收窄**，不做放行：带着它的任务不进派活方的对话收件箱，也不接受按任务标识
 * 发起的外部 Agent 工具动作（见 `tools.ts`）。少了它，成员任务在团长自己的对话面上与一条
 * `@` 出来的任务完全同形，而团长手里正好有 `external_agent_cancel`——实测两次，
 * 任务起跑 5 秒与 18 秒后被团长当成「重复派发」清理掉了。
 * 原委见 `openspec/changes/topos-team-external-convergence/diagnosis-team-dispatch.md`。
 */
export type ExternalTaskOrigin = 'member';
export interface ExternalTask {
  readonly previousDirectory?: ExecutionDirectory;
  readonly lastInstruction?: Pick<
    TaskInstruction,
    'id' | 'text' | 'at' | 'inputId' | 'queueEdited'
  >;
  readonly summaryDelivery?: {
    readonly summaryId: string;
    readonly providerSessionId: string;
    readonly generation: number;
  };
  readonly continuations?: readonly import('./continuation-types.js').ContinuationRecord[];
  readonly continuationPaused?: boolean;
  readonly handoffs?: readonly import('./conversation-messaging.js').HandoffReceipt[];
  readonly handoffsPaused?: boolean;
  readonly deliveryBlocked?: boolean;
  readonly contextDelivery?: import('./context-packet.js').ContextDeliveryState;
  readonly observation?: import('./observation.js').ExternalAgentObservation;
  readonly origin?: ExternalTaskOrigin;
  /**
   * **这条任务挂在哪位成员名下**（`origin === 'member'` 时才有）。
   *
   * 与 `profile.name` 是两个问题：那一格答"跑在谁身上"（`Claude Code` 这个产品），
   * 这一格答"团里的哪个位置领的这件活"（`复核` / `勘察`）。合成一格，同一个产品上的
   * 两位成员在屏幕上就是同一个人——而团队这一屏唯一要回答的问题就是"这一段属于谁"。
   *
   * **不带工作项标识**：那是写给模型看的不透明串，界面拿它没有用；成员名本身就是
   * 用户在团队配置里读得懂的那个名字（`control/rules/user-facing-copy.md`）。
   */
  readonly member?: string;
  /**
   * **呈现归并键**（成员任务才有，派活方给的不透明串）：这条任务经平台呈现端口落下的每一帧都
   * 带上它（`correlation.key`），派活方据它把帧并到自己的卡片上。不上屏、不进模型。
   */
  readonly correlationKey?: string;
  readonly settlements?: readonly {
    readonly instruction: TaskInstruction;
    readonly status: 'failed' | 'cancelled';
    /** 已启动轮次必须保留原执行世代；排队中从未启动的指令没有这一项。 */
    readonly attempt?: WorkItem;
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
  /** 当前已认领指令对应的完整 Work 执行身份，供崩溃恢复结算原世代。 */
  readonly workAttempt?: WorkItem;
  readonly providerSessionId?: string;
  readonly error?: string;
  /** 最近一轮失败的结构化类别（与 `error` 并存）；任务卡据此选已批准的恢复提示。 */
  readonly failureCause?: import('./failure-cause.js').FailureCause;
  readonly ownerPid?: number;
  readonly lifecycleId?: string;
  readonly result?: BlobRef;
}
export interface TaskEvent {
  readonly directory?: ExecutionDirectory;
  readonly kind:
    'input' | 'submitted' | 'provider' | 'state' | 'authorization' | 'result' | 'merge' | 'summary';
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
  readonly beforeInstruction?: (
    task: ExternalTask,
    instruction: TaskInstruction,
    signal: AbortSignal,
  ) => Promise<ExternalTask>;
  readonly openBridge?: (
    task: ExternalTask,
    instruction: TaskInstruction,
    signal: AbortSignal,
  ) => Promise<import('./message-tools.js').MessageBridge | undefined>;
  readonly afterInstruction?: (task: ExternalTask, instruction: TaskInstruction) => Promise<void>;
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
  /** 见 {@link ExternalTaskOrigin}。缺省即「用户 @ 出来的那一次」。 */
  readonly origin?: ExternalTaskOrigin;
  /** 见 {@link ExternalTask.member}。只有成员派出的那条任务写它。 */
  readonly member?: string;
  /** 见 {@link ExternalTask.correlationKey}。 */
  readonly correlationKey?: string;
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
  readonly startCommit?: string;
  /** 直接在 `project` 里执行，不建隔离目录（见 `ExecutionDirectory.inPlace`）。 */
  readonly inPlace?: true;
  readonly text: string;
}

/** 成员派出的那条任务才带的两格（{@link ExternalTask.member} / `correlationKey`）；缺省不写键。 */
export function memberTaskFields(
  request: Pick<DispatchExternalTask, 'member' | 'correlationKey'>,
): Pick<ExternalTask, 'member' | 'correlationKey'> {
  return {
    ...(request.member === undefined ? {} : { member: request.member }),
    ...(request.correlationKey === undefined ? {} : { correlationKey: request.correlationKey }),
  };
}
