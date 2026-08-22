/**
 * 专家团的**展示面**：`TeamConfig`（可能什么展示字段都没写）→ 一份**每一栏都有值**的
 * 视图（`topos-expert-market` D1 / 第 7 步）。
 *
 * 与 `@topos/core` 的 `expertDisplayOf` 是同一个形状、同一条纪律：**配置是声明，
 * 视图是事实**。回退若散在使用点，「这个团里那位叫什么」在目录卡、详情弹窗、
 * 召唤芯片三处各答一遍，而三遍必然漂移。
 *
 * ## 名单里为什么有主理人
 *
 * workbuddy 的 `members[]` 把 lead 与 member 放在同一张表里、用 `role` 区分；本仓的
 * `leader` 是 frontmatter 上的**一个专家名**，不在「## 成员」那一节里。不把他并进
 * 名单，团队详情里最重要的那个人不出现——而用户看团队详情，第一眼找的就是"谁牵头"。
 *
 * 主理人**排在第一位**，且他那一行的 `name` 是**专家名**而不是成员名：配置里他就
 * 没有成员名（编排权按成员名判，而团长的权限不由成员表决定）。这一条要写在这里，
 * 否则下一个人会拿这个 `name` 去 `authorize`，而那是错的。
 *
 * ## 三条回退，各有各的理由
 *
 *  - **成员的职业取成员名**（`定位` / `勘察` / `复核`）：那个词今天写的就是职业。
 *    **不跟着专家走**——`定位` 与 `勘察` 可以用同一个专家，跟着专家走的话两位在名单上
 *    写着同一个职业，而团队详情要说清的正是"这个人在这个团里干什么"。
 *  - **成员的人名回退到职业**（裁决③：本轮不起人名），且**不借专家的人名**：
 *    同专家的两位会因此撞成同一个人名，而名单上两个一模一样的人等于没有名单
 *    （`agent-identity.ts` 的 `memberIdentityOf` 早就为同一件事分过色）。
 *  - **头像借专家的**：这与界面上「图标跟着专家走」是同一条——头像认的是
 *    "用谁的本事"，不是"团里的哪个位置"。自己写了就用自己的。
 */
import type { ExpertDisplay, ExpertName } from '@topos/core';

import type { TeamConfig, TeamMember, TeamName, TeamRole } from './types.js';

/** 一位（含主理人）在团队详情里的一行。 */
export interface TeamMemberDisplay {
  /**
   * 这一行在团里的位置。成员是**成员名**（编排权按它判），
   * **主理人是专家名**——配置里他没有成员名。
   */
  readonly name: string;
  readonly expert: ExpertName;
  readonly displayName: string;
  readonly profession: string;
  readonly avatar?: string | undefined;
  readonly role: TeamRole;
}

export interface TeamDisplay {
  /** 团队标识。**召唤认的是它**，不是下面那些给人看的字。 */
  readonly name: TeamName;
  readonly displayName: string;
  readonly displayDescription: string;
  readonly avatar?: string | undefined;
  readonly tags: readonly string[];
  readonly category?: string | undefined;
  /** 名单。**主理人在第一位**。 */
  readonly members: readonly TeamMemberDisplay[];
}

/** 按专家名取那位专家的展示面。递不进来就整体回退到标识——**取不到不是错**。 */
export type ExpertDisplayLookup = ReadonlyMap<ExpertName, ExpertDisplay>;

function memberRowOf(
  member: TeamMember,
  experts: ExpertDisplayLookup | undefined,
): TeamMemberDisplay {
  const expert = experts?.get(member.expert);
  const profession = member.profession ?? member.name;
  const avatar = member.avatar ?? expert?.avatar;
  return Object.freeze({
    displayName: member.displayName ?? profession,
    expert: member.expert,
    name: member.name,
    profession,
    role: 'member' as const,
    ...(avatar === undefined ? {} : { avatar }),
  });
}

/**
 * 主理人那一行。**三级回退，顺序即裁决**：
 *
 *  1. **配置自己写的那两栏**（`leaderDisplayName` / `leaderProfession`）。专家团包
 *     的清单里就有它们（`members[]` 里 `role: lead` 那一行），这是最准的一份；
 *  2. **他用的那个专家的展示面**。`TEAM.md` 那一路只有这一条路——团长在那份文法里
 *     只有一个专家名，没有他自己的方括号；
 *  3. **标识本身**。与界面上「认不出的原样显示标识」同一条纪律——硬造一个中文名
 *     比露出标识更糟。
 *
 * 顺序不能倒过来：专家那一份是"这个能力叫什么"，配置这一份是"这个团里这个人是谁"，
 * 后者更具体。倒过来的现象是团队详情最上面那一行写着专家的通用职业，而清单里
 * 明明写着他的人名。
 */
function leaderRowOf(
  config: TeamConfig,
  experts: ExpertDisplayLookup | undefined,
): TeamMemberDisplay {
  const leader = config.leader;
  const expert = experts?.get(leader);
  const profession = config.leaderProfession ?? expert?.profession ?? leader;
  const avatar = expert?.avatar;
  return Object.freeze({
    displayName: config.leaderDisplayName ?? expert?.displayName ?? profession,
    expert: leader,
    name: leader,
    profession,
    role: 'leader' as const,
    ...(avatar === undefined ? {} : { avatar }),
  });
}

/**
 * 把一份团队配置的展示面算出来。**纯函数、不读盘**：同一份配置在任何地方算出的
 * 都是同一张名单。
 *
 * `experts` **可选**：目录页手里有全部专家的展示面，而一处只想看看团章的地方
 * 没有，也不该为了看一眼团队去把整个专家目录读一遍。递不进来的代价是主理人那一行
 * 显示专家标识——一次明确的降级，不是一个错误。
 */
export function teamDisplayOf(config: TeamConfig, experts?: ExpertDisplayLookup): TeamDisplay {
  return Object.freeze({
    displayDescription: config.displayDescription ?? config.description,
    displayName: config.displayName ?? config.name,
    members: Object.freeze([
      leaderRowOf(config, experts),
      ...config.members.map((member) => memberRowOf(member, experts)),
    ]),
    name: config.name,
    tags: Object.freeze([...(config.tags ?? [])]),
    ...(config.avatar === undefined ? {} : { avatar: config.avatar }),
    ...(config.category === undefined ? {} : { category: config.category }),
  });
}
