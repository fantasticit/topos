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

/**
 * 外部运行时接管请求（**过渡**：召唤一位由外部运行时执行的条目时，平台据它把会话绑到那个运行时；
 * C8-4 改由运行时插件自己完成后删除）。字段是运行时插件的配置事实，平台不解释。
 */
export interface PluginSummonRuntimeBinding {
  readonly kind: string;
  readonly provider?: string | undefined;
  readonly command?: string | undefined;
  readonly workdir?: string | undefined;
  readonly instructions: string;
  readonly displayName: string;
}

/** 提供方对一个 id 的解释。 */
export interface PluginSummonResolution {
  /** 这一段对话换成谁的人格；不给即不换（例如一组：由提供方自己的运行贡献物化）。 */
  readonly persona?: AgentDefinition | undefined;
  readonly runtimeBinding?: PluginSummonRuntimeBinding | undefined;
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
