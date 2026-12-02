/**
 * **召唤目录贡献**（G4，硬切 C6-3，design §23）：插件列出并解释一批可召唤的条目。
 *
 * 召唤引用是开放的 `{ provider, id }`：`provider` 就是贡献它的插件 id，平台不解析 `id`。
 * 平台只做四件通用的事——把各家条目并进同一份召唤目录（按 `shape` 分组）、召唤时问提供方
 * 这一位在不在、装配时问提供方这一段对话换成谁的人格、提供方不在运行时一律拒绝召唤。
 *
 * 协作语义（一组人如何分工、谁能派谁）**不在这里**：被召唤的是一组时，由提供方自己的运行贡献
 * 从 `PluginRunContext.summon` 读到引用后物化。
 */
import type { AgentDefinition, WorkspaceContext } from '@topos/core';
import type { SummonRef, SummonShape } from '@topos/core/protocol';

import type { PluginExtensionSlotAccess } from './extension-slot-access.js';

/**
 * 目录里的一张卡。除下面几栏外的字段由插件自己定义，平台原样转交给客户端（与专家包的
 * 插件投影同一条规矩）；`provider` 由平台填写，插件自报的一律覆盖。
 */
export interface PluginSummonListing {
  readonly [field: string]: unknown;
  readonly id: string;
  readonly shape: SummonShape;
  /** 被召唤之后说话的那一位（用于提及与头像对齐）。 */
  readonly lead: string;
}

export interface PluginSummonProviderContext {
  readonly workspace: WorkspaceContext;
}

/** 提供方对一个 id 的解释。 */
export interface PluginSummonResolution {
  /** 本次运行可用工具子集；缺省跟随宿主，空集合禁用全部工具。 */
  readonly availableToolNames?: readonly string[] | undefined;
  /** 这一段对话换成谁的人格；不给即不换（例如一组：由提供方自己的运行贡献物化）。 */
  readonly persona?: AgentDefinition | undefined;
  /**
   * 这一位**不由主模型作答**：召唤改选时提供方已经把会话交给别处接管（见
   * {@link PluginSummonProviderContribution.transition}）。平台在主模型这条路上装配到它时当场
   * 拒绝（`SUMMON_NOT_ROUTED`），文字原样用 `message`（提供方按三段式写）——走到这里只说明
   * 接管没有生效，继续跑就是主模型顶着这一位作答。召唤改选那一刻平台不看它。
   */
  readonly unrouted?: { readonly message: string } | undefined;
}

/**
 * 落定一次召唤改选时提供方交给平台的事实。
 *
 * `delegates`：这一位由哪些插件代管（会话交给了它们接管）。平台记在会话的召唤状态里；提供方此后
 * 停用（排空、停用、撤销）而来不及自己收回时，**平台**取消这条会话的召唤，并逐个调代管方的
 * `session-input` 贡献 `release` 让它们解绑——不靠提供方自觉。代管方必须正在运行、且实现了
 * `release`，否则这次改选按失败处理。只有改选后那一位的提供方交的才算。
 */
export interface PluginSummonCommitOptions {
  readonly delegates?: readonly string[] | undefined;
}

/**
 * 一次召唤改选里交给提供方的事实。`previous` / `next` 只给**本目录**的条目：改选前后若有一边
 * 不是本目录的，那一边是 `undefined`。
 */
export interface PluginSummonTransitionContext {
  readonly workspace: WorkspaceContext;
  readonly sessionId: string;
  readonly previous?: string | undefined;
  readonly next?: string | undefined;
  /** 进程级扩展槽（只含启用集合里的插件）：提供方据它把会话交给槽上的贡献者。 */
  readonly slots: PluginExtensionSlotAccess;
  /**
   * 落定这次改选（写会话状态与留痕）。提供方**恰好调一次**：抛错即这次改选失败，提供方负责
   * 撤回自己在调用前做的事；不调或调两次平台都按失败处理。
   */
  commit(options?: PluginSummonCommitOptions): Promise<void>;
}

export interface PluginSummonProviderContribution {
  list(
    context: PluginSummonProviderContext,
  ): readonly PluginSummonListing[] | Promise<readonly PluginSummonListing[]>;
  /** `undefined` 即这个 id 不在本目录里（召唤被拒、装配报「找不到」）。 */
  resolve(
    context: PluginSummonProviderContext,
    id: string,
  ): PluginSummonResolution | undefined | Promise<PluginSummonResolution | undefined>;
  /** 删除一条本目录的条目；返回 `false` 即不可删（例如随插件提供的内置条目）。 */
  remove?(context: PluginSummonProviderContext, id: string): boolean | Promise<boolean>;
  /**
   * 本插件能让**带名单的专家包**（召唤目录里形状为 `group` 的包）协同工作。召唤这样的包时，
   * 平台要求至少一个声明了它的提供方在运行，否则拒绝召唤——不让主理人一人顶着一份派不动人的
   * 团章跑完一整轮。
   */
  readonly packageGroups?: boolean | undefined;
  /**
   * 本会话的召唤改选落定时，让提供方把会话交给（或收回自）它负责的执行方。只在改选前或改选后
   * 有一边是本目录的条目时调用；平台在同一会话的改选锁内调，提供方经 `commit` 落定。不实现即
   * 平台直接落定。
   */
  transition?(context: PluginSummonTransitionContext): Promise<void>;
}

export function summonProviderContribution(
  contribution: PluginSummonProviderContribution,
): PluginSummonProviderContribution {
  return Object.freeze(contribution);
}

/** 装配期交给运行贡献的召唤事实：这段对话带着谁，以及（下一轮生效的）改选入口。 */
export interface PluginRunSummon {
  readonly current?: SummonRef | undefined;
  /** 改选本会话的召唤（`undefined` 即不带）；落会话状态，下一轮装配生效。 */
  select(ref: SummonRef | undefined): Promise<void>;
}
