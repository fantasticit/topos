/**
 * 专家团：**配置，不是临时组队**。
 *
 * 模型不能在运行时"叫几个人来帮忙"——那样每次组出来的阵容都不一样，事后没人答得出
 * "上次是谁干的"。团队由用户编排、可版本化、可审计，模型只能**召集**一个已存在的团队。
 *
 * 三条结构性决定（全部来自 spec，且都**由机制而非提示词兑现**）：
 *
 *  1. **编排权由工具面强制**：团长可在任意层级建项并指派给任意成员；成员只能建
 *     自己节点的子项，且指派对象只能是自己。成员想让别人干活，只能向团长报告。
 *     靠提示词约束等于没有约束——模型偏离提示词是常态，不是异常。
 *  2. **成员之间只经黑板间接可见**，不直接对话。两两通信的协调开销模型处理不了：
 *     n 个成员就有 n² 条边，而每条边上的信息都要占某个人的上下文。
 *  3. **写冲突靠隔离而非纪律**：并发写同一路径要么各自独立副本、要么串行化。
 *     "请注意不要同时改同一个文件"这种话，写进提示词只是让事故显得可以预料。
 */
import type { ExpertName } from '../expert/types.js';
import type { WorkflowName } from '../workflow/types.js';

export type TeamName = string;
/** 成员名。团内唯一，与专家名不同——同一个专家可以出现在两个位置上。 */
export type MemberName = string;

export interface TeamMember {
  readonly name: MemberName;
  readonly expert: ExpertName;
  /** 这个成员能不能写文件。**缺省不能**——与子代理默认只读同一条理由。 */
  readonly writable?: boolean | undefined;
}

export interface TeamConfig {
  readonly name: TeamName;
  readonly description: string;
  /**
   * 团章：**唯一的共享真相**（目标与验收标准）。
   *
   * 成员的私有上下文互不可见，黑板上是各自的结论；只有这一段是所有人共享的前提。
   * 它写在配置里而不是运行时生成，因为"我们要达成什么"不该每轮都重新解释一遍。
   */
  readonly charter: string;
  readonly leader: ExpertName;
  readonly members: readonly TeamMember[];
  /** 团专属技能与流程。缺省即只用工作区级的那些。 */
  readonly skills?: readonly string[] | undefined;
  readonly workflows?: readonly WorkflowName[] | undefined;
}

/** 在团队里的角色。**编排权只看这个**。 */
export const TEAM_ROLES = ['leader', 'member'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

/** 一次工具调用的调用者身份。由装配点注入，**不由模型自称**。 */
export interface TeamActor {
  readonly team: TeamName;
  readonly role: TeamRole;
  /** `role === 'member'` 时必有。 */
  readonly member?: MemberName | undefined;
}

/**
 * 黑板上的一条记录。
 *
 * **只追加**：黑板是"谁得出了什么结论"的账，不是共享可变状态。可改写的话，
 * 一个成员就能悄悄推翻另一个成员的结论，而事后没有任何痕迹。
 */
export interface BlackboardEntry {
  readonly team: TeamName;
  readonly by: MemberName;
  /** 主题：读的一方按它取，不必读全部。 */
  readonly topic: string;
  readonly content: string;
  readonly at?: number | undefined;
}

export const TEAM_ERROR_CODES = [
  'team-not-found',
  'team-invalid',
  'member-not-found',
  /** 成员试图指派他人，或试图在自己节点之外建项。 */
  'not-authorized',
  /** 写锁被别人握着（串行化那条路）。 */
  'write-locked',
  /**
   * 入参本身不合法（空的成员名、空的主题、空的路径）。
   *
   * 从前只能挑 `write-locked` 顶上——而那条说的是"别人正握着锁"，与"你传了个空路径"
   * 是两件毫不相干的事，调用方据码分流时会被引到完全错误的出路上。
   */
  'invalid-input',
  /**
   * 落盘的记录不属于这条流（黑板流里混进锁记录，或反之）。
   *
   * 与 `team-invalid` 分开：后者说的是"这份配置写错了"，前者说的是"一次串流事故"。
   */
  'corrupt-record',
] as const;
export type TeamErrorCode = (typeof TEAM_ERROR_CODES)[number];

export class TeamError extends Error {
  readonly code: TeamErrorCode;

  constructor(code: TeamErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TeamError';
    this.code = code;
  }
}

/** 团队配置的来源。只读，与专家、流程同规矩。 */
export interface TeamSource {
  list(): Promise<readonly TeamName[]>;
  load(name: TeamName): Promise<string | null>;
}
