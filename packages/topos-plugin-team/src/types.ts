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
import type { ExpertName } from '@topos/core';
import type { ExtensionAssignee, WorkAssignee } from '@topos/plugin-work';

export type TeamName = string;
/**
 * 团专属流程的名字。
 *
 * **刻意不从 `@topos/plugin-workflow` 引**：那会让核心为了一个 `string` 别名去依赖
 * 一个插件包，而依赖方向是反的（插件依赖核心）。团章里这一行是**一串名字**，
 * 团队自己一个字都不解释——真去按名字取模板的是流程插件，那时它拿的是自己的
 * `WorkflowName`，两边本来就是同一个 `string`。
 *
 * 这也是搬家暴露出来的一条规矩：**核心里剩下的块只许引用外置块的"名字"，不许引用
 * 它的类型**。名字是数据，类型是依赖。
 */
export type WorkflowName = string;
/** 成员名。团内唯一，与专家名不同——同一个专家可以出现在两个位置上。 */
export type MemberName = string;

export interface TeamMember {
  /**
   * 成员名。**团内唯一，编排权按它判**——同时它今天就承担着「职业」这个角色
   * （`定位` / `勘察` / `复核` 都是职业名，不是人名）。展示面的 `profession`
   * 因此缺省回退到它，见 `display.ts`。
   */
  readonly name: MemberName;
  readonly expert: ExpertName;
  /** 这个成员能不能写文件。**缺省不能**——与子代理默认只读同一条理由。 */
  readonly writable?: boolean | undefined;
  /**
   * ── 这一位的展示面（`topos-expert-market` 第 7 步）──────────────────
   * 三栏全可选、全有回退，写在成员行的方括号里：`[人名: 小满] [职业: 排障工程师]`。
   */
  /** 人名。**缺省回退到职业**——本轮不给内置的那几位起人名（裁决③）。 */
  readonly displayName?: string | undefined;
  /** 职业。**缺省回退到成员名**，因为成员名今天写的就是职业。 */
  readonly profession?: string | undefined;
  /** 头像（相对包目录）。**缺省借这位用的那个专家的**——认的是"用谁的本事"。 */
  readonly avatar?: string | undefined;
}

export interface TeamConfig {
  readonly name: TeamName;
  /**
   * 一句话说清这个团队干什么。**这是模型面**（团队清单），与专家那侧同一条裁决：
   * 一个字不改；给用户看的那句话是 `displayDescription`。
   */
  readonly description: string;
  /**
   * ── 团队自己的展示面（`topos-expert-market` 第 7 步）─────────────────
   * 全可选、全有回退（唯一定义在 `display.ts`），写在 frontmatter 里。
   */
  readonly displayName?: string | undefined;
  /** 给用户看的一句话。**缺省逐字回退到 `description`**，且回退在界面上无痕。 */
  readonly displayDescription?: string | undefined;
  readonly avatar?: string | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly category?: string | undefined;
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

/**
 * 团队成员这一支执行者的**派发键**（`topos-pluggable-core` D5 的另一半）。
 *
 * `WorkAssignee` 此前有一支硬编码的 `{ kind: 'member', member }`，住在工作项那一块的
 * 类型里——那等于让工作项认识团队。现在它是一个 `ExtensionAssignee` 信封：
 * `extKind` 就是这个常量，`params.member` 是本包自己认识的那个字段。
 *
 * **这个字符串同时是三样东西的键**，且必须是同一个：执行体注册表的键、
 * `dispatchKeyOf` 的返回值（也就是 `WorkItemView.assignee` 的线上取值）、
 * 以及编排权判定「这是谁的节点」的判据。分开写就等于让三处慢慢分叉。
 */
export const MEMBER_ASSIGNEE_KIND = 'topos.team.member';

/** 造一支成员执行者。**只此一处**——手拼信封的地方多一处就多一个拼错的机会。 */
export function memberAssignee(member: MemberName): ExtensionAssignee {
  return { kind: 'extension', extKind: MEMBER_ASSIGNEE_KIND, params: { member } };
}

/**
 * 这一项是不是派给某个成员的，是的话派给谁。
 *
 * **认不出就返回 `undefined`**，不抛：一棵树上绝大多数项不是成员项，那是正常形态。
 * 成员名逐字段校验类型而不是 `as`：`params` 是 `Record<string, unknown>`，
 * 一条被别的东西写坏的记录不该在这里被当成一条合法的成员记录接着往下跑——
 * 而这条判定正是编排权的支点，判错就是判错了权。
 */
export function memberParamsOf(assignee: WorkAssignee): MemberName | undefined {
  if (assignee.kind !== 'extension' || assignee.extKind !== MEMBER_ASSIGNEE_KIND) {
    return undefined;
  }
  const member = assignee.params.member;
  return typeof member === 'string' && member !== '' ? member : undefined;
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
  /**
   * 落一份团队配置的**文本**。
   *
   * **可选**：来源可以是只读的（插件自带的那批、将来从数据库取的那种），而只读
   * 不是一种错误。没有它时 `team_create` 如实报"这个来源不支持新建"——比给一个
   * 空实现强得多：空实现会让模型以为建好了，然后召集不到。
   *
   * 与 `load` 同规矩：**不解析、不校验内容**。合不合法由 `parseTeamConfig` 判，
   * 判两遍必然漂移出两套结论。名字仍要过安全片段校验——写路径比读路径更危险，
   * 读错顶多泄漏，写错是覆盖。
   */
  save?(name: TeamName, text: string): Promise<void>;
}
