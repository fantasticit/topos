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

import { MEMBER_ASSIGNEE_KIND, memberRefOf } from './member-ref.js';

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
  /**
   * 「试试这样问我」：点一下就填进输入框并召唤的那几句。**与 `ExpertConfig.quickPrompts`
   * 同一栏**，因此形态也必须一样——缺席即缺席（空表与没写不是一回事，见 `parse.ts`），
   * 恒是表那条约定属于**展示面那一层**（宿主的 `displayOf`），不属于配置本身。
   */
  readonly quickPrompts?: readonly string[] | undefined;
  readonly category?: string | undefined;
  /**
   * 团章：**唯一的共享真相**（目标与验收标准）。
   *
   * 成员的私有上下文互不可见，黑板上是各自的结论；只有这一段是所有人共享的前提。
   * 它写在配置里而不是运行时生成，因为"我们要达成什么"不该每轮都重新解释一遍。
   */
  readonly charter: string;
  /**
   * 成员实际共享的团章。缺省与 `charter` 相同；专家团包可用它把主理人正文里只属于
   * 调度者的手册隔离掉，同时仍把团队目标与共同前提交给成员。
   *
   * 这不是第二份可编辑团章：`TEAM.md` 来源不会填写它。只有把“主理人正文”兼作团章的
   * 包来源才需要显式给出成员安全的共享摘要。
   */
  readonly memberCharter?: string | undefined;
  readonly leader: ExpertName;
  /**
   * ── 主理人这一位的展示面 ─────────────────────────────────────────────
   *
   * **两栏都可选，而缺席的理由随来源不同**：
   *
   *  - `TEAM.md` 那一路**给不出**——团长在那份文法里只有一个专家名，没有他自己的
   *    方括号。`display.ts` 于是从他用的那个专家的展示面借（借不到就露出标识）。
   *  - 专家团包那一路**清单里就写着**（`members[]` 里 `role: lead` 那一行，
   *    workbuddy 的实物形态），`teamFromExpertPackage` 直接落在这里。
   *
   * 不把主理人塞进 `members`：编排权按成员名判，而团长的权限不由成员表决定
   * （`display.ts` 开头那段裁决写得很清楚，这两栏是它的补足，不是它的替代）。
   */
  readonly leaderDisplayName?: string | undefined;
  readonly leaderProfession?: string | undefined;
  readonly members: readonly TeamMember[];
  /** 团专属技能与流程。缺省即只用工作区级的那些。 */
  readonly skills?: readonly string[] | undefined;
  readonly workflows?: readonly WorkflowName[] | undefined;
}

/**
 * 派发键与 `ref` 的构造**都搬去了 `member-ref.ts`**，这里只是转出去。
 *
 * 搬家的理由：`ref` 的格式此前只有构造没有解析，于是消费者各自拆字符串或者干脆不拆
 * （界面把整串 `ref` 当人名印了出来）。构造与解析必须成对存在，而解析要给 webview 引，
 * 引不动这个文件——它连着 `@topos/plugin-work` 的类型与整棵运行时。完整论证在那边的文件头。
 */
export { MEMBER_ASSIGNEE_KIND, memberRefOf };

/**
 * 造一支成员执行者。**只此一处**——手拼信封的地方多一处就多一个拼错的机会。
 *
 * **身份与参数写两处，这份冗余是有意的**（`topos-team-orchestration` D1），而且两处
 * 装的**不是同一个值**：
 *
 *  - `ref` 是**身份**，它上线（`WorkItemView.assigneeRef`），界面据它把工作项与名册
 *    对起来，工作项那一块据它判并发。**它带团队限定**——成员名只在团内唯一，
 *    两个团各有一位 `reviewer` 时裸成员名会让它们共用一把并发键（论证见 `member-ref.ts`）。
 *  - `params.member` 是**裸成员名**，是本包自己认识的参数，**保留不删**——`memberParamsOf`
 *    是编排权判定的支点（`authority.ts`），它逐字段校验类型而不是 `as`，那条纪律不该
 *    为省一个字段而放弃。
 *
 * 两处不再恒等，因此那条锁也换了形态：钉的是 `memberOfRef(ref)` 拆回来等于入参
 * （`test/member-ref.test.ts` 的 Wire 一条）。
 */
export function memberAssignee(team: TeamName, member: MemberName): ExtensionAssignee {
  return {
    kind: 'extension',
    extKind: MEMBER_ASSIGNEE_KIND,
    params: { member },
    ref: memberRefOf(team, member),
  };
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

/**
 * 团队配置的来源。
 *
 * ## 它吐配置，不吐文本——这一条换过一次
 *
 * 从前 `load` 吐的是 `TEAM.md` 的**原文**，由调用方各自 `parseTeamConfig` 一遍。
 * 那个形状预设了「一个团队总有一份文本表示」，而这个预设已经不成立了：
 * 随仓预制的团队现在住在**专家包**里（清单 + `agents/*.md`），它的团章是主理人的
 * 正文，而那份正文**装不进 `TEAM.md`**（它有 `## ` 小节，`splitSections` 当场抛，
 * 见 `from-package.ts` 的文件头）。硬要给它编一份文本表示，就是把刚合并掉的
 * 「同一个团队两份表示」又造回来。
 *
 * 于是接缝上移一层：**来源负责给出一份读得懂的团队，怎么读出来的是它自己的事。**
 * `<ws>/teams/<名>/TEAM.md` 那一路照旧（`createNodeTeamSource` 内部解析），
 * 专家包那一路走 `teamFromExpertPackage`，两者在这个接口上会合。
 */
export interface TeamSource {
  list(): Promise<readonly TeamName[]>;
  /** **没有这个团队就是 `null`**，不是抛——「这个工作区还没有团队」是正常状态。 */
  load(name: TeamName): Promise<TeamConfig | null>;
  /**
   * 落一份团队配置。
   *
   * **可选**：来源可以是只读的（专家包那一批、将来从数据库取的那种），而只读
   * 不是一种错误。没有它时 `team_create` 如实报"这个来源不支持新建"——比给一个
   * 空实现强得多：空实现会让模型以为建好了，然后召集不到。
   *
   * 收 `TeamConfig` 而不是文本：**「这份文本长什么样」只该有一个答案**，
   * 而那个答案是 `serializeTeamConfig`。让调用方自己序列化一遍，就是第二个写法。
   * 名字仍要过安全片段校验——写路径比读路径更危险，读错顶多泄漏，写错是覆盖。
   */
  save?(name: TeamName, config: TeamConfig): Promise<void>;
}
