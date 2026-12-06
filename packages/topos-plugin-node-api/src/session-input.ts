/**
 * **会话输入认领（U19）：一句用户输入在交给主模型之前，问一遍有没有插件要接手。**
 *
 * 平台只负责四件事：幂等之后、主模型之前按注册顺序逐个问；至多一个插件认领（两个都认领
 * 即整句拒收，谁都不启动）；认领者的错误原样抛给提交方，**绝不静默回落主模型**；认领之后
 * 的会话相位、提问、停止与队列一律经 {@link PluginSessionControl} 汇报。
 *
 * 平台不解释输入文法，也不读附注内容：`annotation` 是客户端在 `session.submit` 里写给本插件
 * 的那一格，`state` 是本插件交平台排队时自己留的那一格，两者都原样交回本插件。
 */
import type {
  ApprovalCause,
  ApprovalDecision,
  BoundaryViolation,
  InputOutcome,
  InputRequest,
  PermissionCategory,
} from '@topos/core';
import type { PluginSessionEngineSelection } from '@topos/plugin-contract';

import type { PluginSessionContextFragment } from './session-context.js';
import type { PluginSessionToolAccess, PluginSessionToolAccessOptions } from './session-tools.js';

/** 平台会话表里的相位；插件只读它来判断这一句是否该先排队。 */
export type PluginSessionPhase = 'idle' | 'running' | 'queued' | 'needs-input' | 'error';

/** 一条会话的确切地址：工作区显式给出，平台不从「当前选中」去猜。 */
export interface PluginSessionRef {
  readonly sessionId: string;
  readonly workspaceId: string;
}

export interface PluginSessionInput {
  readonly id: string;
  readonly inputId?: string | undefined;
  readonly text: string;
  readonly at: number;
  /** 这一句带着无人值守的预先批准；直接提问用户的路径必须据此拒绝或降级。 */
  readonly preapproved: boolean;
  /** 客户端在 session.submit 里写给本插件的附注（annotations[本插件 id]）。 */
  readonly annotation?: Readonly<Record<string, unknown>> | undefined;
  /** 本插件上一次把这一句交平台排队时留的私有状态（放行时原样交回）。 */
  readonly state?: Readonly<Record<string, unknown>> | undefined;
  /**
   * 用户在模型菜单里选中的本插件引擎行（`declares.sessionEngines`）。平台只把它交给声明该引擎的
   * 插件，别的插件问不到；`ref` 原样交回，平台不解析。缺省即这一句没有指定引擎。
   */
  readonly engine?: PluginSessionEngineSelection | undefined;
  /**
   * 这条会话当前召唤的人格（平台按与主模型同一套召唤解析取得）。只随 `engine` 一起交给被点名
   * 执行这一句的引擎拥有者，别的插件拿不到；会话没有召唤、或召唤不带人格时缺省。
   */
  readonly persona?: PluginSessionPersona | undefined;
  /**
   * 已启用插件为这一句贡献的上下文（`session-context` 贡献），按注册顺序。与 `persona` 同一道闸：
   * 只随 `engine` 交给被点名的引擎拥有者；没有任何贡献时缺省。
   */
  readonly context?: readonly PluginSessionContextFragment[] | undefined;
}

/** 交给执行方的人格：名字与正文原样，平台不加包装。 */
export interface PluginSessionPersona {
  readonly name: string;
  readonly instructions: string;
}

export interface PluginSessionInputContext {
  readonly session: PluginSessionRef;
  readonly input: PluginSessionInput;
  /** 这一句是不是刚从平台会话队列里放行出来的。 */
  readonly fromQueue: boolean;
  /** 平台会话表此刻的相位与是否还有积压（决定这一句是否该先排队）。 */
  readonly phase: PluginSessionPhase;
  readonly backlog: boolean;
  /**
   * 这一句若被按轮认领（不持有会话）即成为一轮运行，平台为它预先分配的轮次标识。认领者这一轮的
   * 呈现帧与实时帧都应带这个 `runId`，才会与平台发的运行开始、结束帧归在同一轮。
   */
  readonly turn: PluginSessionTurn;
  /** 平台的插件输入转换（与主模型同一份）；平台不解释转换出的文法。 */
  transformInput(text: string): Promise<string>;
}

export interface PluginSessionTurn {
  readonly runId: string;
}

/**
 * 按轮认领的这一轮怎么收场，由认领者在 `settled` 时汇报。平台据此发运行结束帧、往会话日志写
 * 运行收场记账（耗时由平台按认领启动到收场的墙钟计）。缺省按 `ok`。
 */
export interface PluginSessionSettlement {
  readonly status: 'ok' | 'error' | 'interrupted';
}

/** 运行进行中交给认领者的那一句插话。 */
export interface PluginSessionSteerInput {
  readonly id: string;
  readonly text: string;
  readonly at: number;
  readonly inputId?: string;
}

export type PluginSessionInputClaim =
  | { readonly kind: 'unclaimed' }
  /**
   * 平台回显这一句、切 running，然后调 `start()`；本插件此后经 PluginSessionControl 汇报。
   * 认领前不得产生执行副作用：重复认领时平台两边都不 `start`，只调 `abandon` 让认领者释放
   * 准备期间占住的东西（锁、临时副本）。
   */
  | {
      readonly kind: 'claimed';
      readonly start: () => void;
      readonly abandon?: ((reason: Error) => void) | undefined;
      /**
       * 这一认领接管的是**整条会话**（例如固定执行引擎的会话），不只是这一句。平台把认领者
       * 写进会话日志作为归属事实；此后认领者缺席时，平台对这条会话的提交一律拒绝，不交主模型。
       *
       * 不给即按轮认领：平台以 `turn.runId` 为这一轮发运行开始帧，认领者收场时调 `settled`，
       * 平台随之发运行结束帧并记运行收场。
       */
      readonly holdSession?: true | undefined;
      /**
       * 这一轮收插话（可选）：用户在这一轮进行中交上来的一句，平台当场转交，由认领者并进正在
       * 进行的这一轮（例如交给执行方在当前步骤结束后读入）。答 `true` 即已收下——认领者负责按
       * 「模型可见即已记录」把它记进会话日志（`user.message`，`delivery: 'steer'`）；答 `false`
       * （此刻接不住）或不给本字段，平台让用户改走排队。
       */
      readonly steer?: ((input: PluginSessionSteerInput) => Promise<boolean>) | undefined;
    }
  /** 交平台会话队列排队；放行时 fromQueue=true 再问一次，并带回 state。 */
  | { readonly kind: 'queued'; readonly state: Readonly<Record<string, unknown>> };

/** 平台会话队列控制面的动作；认领者自带队列时由它解释。 */
export type PluginSessionQueueAction =
  'remove' | 'update' | 'reorder' | 'edit.start' | 'edit.cancel' | 'promote';

export const PLUGIN_SESSION_QUEUE_ACTIONS: readonly PluginSessionQueueAction[] = Object.freeze([
  'remove',
  'update',
  'reorder',
  'edit.start',
  'edit.cancel',
  'promote',
]);

export interface PluginSessionQueueParams {
  readonly id?: string | undefined;
  readonly ids?: readonly string[] | undefined;
  readonly text?: string | undefined;
}

/** 队列动作的平台上下文：改写正文时要过与提交同一份的插件输入转换。 */
export interface PluginSessionQueueContext {
  transformInput(text: string): Promise<string>;
}

/**
 * 平台收回一条会话时交给代管方的事实。今天只有一种原因：这条会话的召唤由平台取消了——召唤提供方
 * 已停用，它没有机会自己收回（`summon-cancelled`）。
 */
export interface PluginSessionReleaseContext {
  readonly session: PluginSessionRef;
  readonly reason: 'summon-cancelled';
}

export interface PluginSessionInputContribution {
  claim(context: PluginSessionInputContext): Promise<PluginSessionInputClaim>;
  /**
   * 平台收回本插件代管的会话（可选）。只对召唤提供方落定时登记为代管方
   * （`PluginSummonCommitOptions.delegates`）的那些会话调用；本插件据此解绑、停下在飞的任务，
   * 此后不再认领这条会话的输入。不实现即不能被登记为代管方。
   */
  release?(context: PluginSessionReleaseContext): Promise<void>;
  /** 本插件接管的会话自带队列时提供；平台的 session.queue.* 只转给本会话的认领者。 */
  readonly queue?:
    | {
        act(
          session: PluginSessionRef,
          action: PluginSessionQueueAction,
          params: PluginSessionQueueParams,
          context: PluginSessionQueueContext,
        ): Promise<unknown>;
      }
    | undefined;
}

export function sessionInputContribution(
  contribution: PluginSessionInputContribution,
): PluginSessionInputContribution {
  return Object.freeze(contribution);
}

/** 公开队列快照里的一项：正文是用户原文，平台照原样转给客户端。 */
export interface PluginSessionQueueItem {
  readonly id: string;
  readonly text: string;
  readonly at: number;
}

export interface PluginSessionAnswer {
  readonly outcome: InputOutcome;
  readonly value?: string;
  readonly choiceId?: string;
  /** 多选题（`InputRequest.multiple`）选中的选项，按界面给出的顺序。 */
  readonly choiceIds?: readonly string[];
}

export interface PluginSessionAskOptions {
  /** 本插件撤回这次提问（原生侧已自行结算等）：平台收卡并以 cancelled 结算。 */
  readonly signal?: AbortSignal | undefined;
}

/**
 * 被认领会话的执行方申请一次越界权限。平台按宿主同一套审批策略裁决并记两本账（中央审计与会话日志）；
 * 宿主的长期允许规则、自主模式与完全访问都不代放行，放行只能由用户当场决定：「允许一次」，或目标
 * 稳定时（命令、路径、网络目标、外部服务）选「本次任务期间」——之后本会话里同一目标的申请由平台
 * 按那条会话级授权直接放行、不再出卡（答复的 `scope` 为 `session`）。
 */
export interface PluginPermissionRequest {
  /** 本插件对这次原生动作的不透明关联键；进审计与界面关联，平台不解释。 */
  readonly callId: string;
  /**
   * 动作名：进审计；作答卡的标题不用它，由 `category` 决定。对话记录里的历史请求行仍会显示它，
   * 所以仍须是已批准的文字（与类别标题一致即可）。
   */
  readonly toolName: string;
  /** 动作类别：平台据它给卡片取标题（执行命令、写入文件、访问网络、调用工具、向运行中的命令发送输入）。 */
  readonly category: PermissionCategory;
  /** 将被执行的那份入参；平台冻结快照，答复里交回的就是它。 */
  readonly input: unknown;
  /** 必填：没有越界就不该来问。命令类的 `shell` 由宿主按系统填写，载荷给的不作数。 */
  readonly violation: BoundaryViolation;
  /** 本会话执行方此刻的沙箱档；只读档的越界申请直接拒绝并入账，不出卡。 */
  readonly sandboxMode: 'read-only' | 'workspace-write' | 'danger-full-access';
  /** 卡片上的请求方：显示名与不透明品牌种子；插件标识由平台按端口身份填写。 */
  readonly requester: { readonly name: string; readonly product?: string | undefined };
}

export interface PluginPermissionOptions {
  /** 本插件撤回这次申请（原生侧已自行结算等）：平台收卡并以 cancelled 结算。 */
  readonly signal?: AbortSignal | undefined;
  /** 无人值守（`PluginSessionInput.preapproved`）：只会收得更严，判 unavailable、不出卡。 */
  readonly unattended?: boolean | undefined;
}

export interface PluginPermissionAnswer {
  /** 只有 `allowed-once` 可以执行，且只执行这一次。 */
  readonly decision: ApprovalDecision;
  /**
   * 放行的范围：`session` 表示这次放行出自本会话的会话级授权（用户当场选了「本次任务期间」，
   * 或此前选过、这次由平台按它直接放行），执行方可把同一目标在原生会话里也记为本会话允许；
   * 其余（含未放行）为 `call`。旧宿主不给即按 `call`。
   */
  readonly scope?: 'call' | 'session' | undefined;
  readonly cause: ApprovalCause;
  /** 交还执行方（模型）的说明。 */
  readonly modelText: string;
  /** 审批时冻结的入参；放行时执行必须用它。 */
  readonly input: unknown;
  /** 放行的动作收场后回报一次结果，写进执行记录；未放行或重复回报不写。 */
  recordExecution(result: {
    readonly ok: boolean;
    readonly code?: string | undefined;
    readonly exitCode?: number | null | undefined;
  }): Promise<'recorded' | 'not-required' | 'unknown'>;
}

export interface PluginSessionPhaseOptions {
  readonly error?: string | undefined;
  readonly cancelled?: boolean | undefined;
  /** 已失败的认领输入标识，取自该输入的 PluginSessionInput.id。 */
  readonly failedInputId?: string | undefined;
  /** 实际执行的用户原文，队列改写时可与首次回显不同。 */
  readonly failedInputText?: string | undefined;
}

/**
 * 认领者经它汇报会话状态。端口由平台按调用方确切 generation 签发，身份不由插件自报；
 * 下列方法除 `adopt` 与（归属者的）`publishQueue` 外只对「本插件认领/接管的会话」生效，否则抛
 * PLUGIN_SESSION_NOT_OWNED。
 */
export interface PluginSessionControl {
  /** 接管一条当前无人认领、且平台没在跑的会话（例如恢复后继续接力）；被别的插件占着就拒。 */
  adopt(session: PluginSessionRef): void;
  /** 本插件此刻是否持有这条会话。 */
  owns(session: PluginSessionRef): boolean;
  setPhase(
    session: PluginSessionRef,
    phase: Exclude<PluginSessionPhase, 'error'>,
    options?: PluginSessionPhaseOptions,
  ): void;
  /**
   * 平台停住一次提问、推请求帧并切 needs-input；停止、插件排空或 `options.signal` 撤回时以
   * cancelled 兑现并收卡。
   */
  ask(
    session: PluginSessionRef,
    request: InputRequest,
    options?: PluginSessionAskOptions,
  ): Promise<PluginSessionAnswer>;
  /**
   * 申请一次越界权限（见 {@link PluginPermissionRequest}）。同一会话同一时刻只出一张卡，其余排队；
   * 超时按拒绝结算并收卡；停止、本插件排空或撤回时以 cancelled 结算。放行落定后平台再核对一次
   * 归属、工作区与插件这一代，任一不再成立即改判 cancelled。答复后相位不自动切回，由本插件 `setPhase`。
   * 请求形状不合法时抛 TypeError，不出卡。
   */
  askPermission(
    session: PluginSessionRef,
    request: PluginPermissionRequest,
    options?: PluginPermissionOptions,
  ): Promise<PluginPermissionAnswer>;
  /**
   * 取本插件认领的这条会话的工具访问（协议 1.16 起，见 {@link PluginSessionToolAccess}）。
   * 不在认领中即抛 PLUGIN_SESSION_NOT_OWNED；清单没有声明 `declares.sessionToolAccess` 即抛
   * PLUGIN_SESSION_TOOL_ACCESS_UNDECLARED。认领收回后，已取得的端口上的调用一律以取消结算。
   */
  tools(
    session: PluginSessionRef,
    options: PluginSessionToolAccessOptions,
  ): PluginSessionToolAccess;
  /** 用户停止这条会话时回调；触发前平台已撤掉本会话停着的提问。返回取消订阅。 */
  onStop(session: PluginSessionRef, listener: (reason: string) => void): () => void;
  /**
   * 本插件自带队列的公开快照；`undefined` 表示交还平台队列。没有认领这条会话时也可以发（例如宿主重启后
   * 一激活就先为自己占着的会话报一份）：平台只认会话归属事实上的那一位报的，归属是别的插件即拒。
   */
  publishQueue(
    session: PluginSessionRef,
    items: readonly PluginSessionQueueItem[] | undefined,
  ): void;
  /**
   * 本插件这一段收场：平台释放认领、交还队列，并放行会话队列里排着的下一句。按轮认领的一轮先按
   * `settlement` 记运行收场（先落盘、再发结束帧），之后才释放与放行；返回的 Promise 在这些都做完时兑现。
   * 不在认领中即同步抛 PLUGIN_SESSION_NOT_OWNED。
   */
  settled(session: PluginSessionRef, settlement?: PluginSessionSettlement): Promise<void>;
}
