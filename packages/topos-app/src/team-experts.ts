import { memberIdentityOf, type AgentIdentity } from './agent-identity.js';
import { workItemIdOfRow } from './transcript-member.js';
import type { GuiRow } from './transcript-model.js';

/**
 * 黑板卡上的一位**团队成员**。
 *
 * 与子代理刻意分开：子代理是一次性的上下文防火墙（匿名、结论直接回给父代理），
 * 成员是团里的长期身份（具名、受编排权约束、结论走黑板）。合成一个类型之后，
 * 名册就只剩"一堆在跑的东西"，而用户最需要分辨的正是这一位是哪一种。
 */
export interface TeamMemberRow {
  /** 行标识（成员 + 工作项）。**只做 key，不上屏**——它带着不透明的工作项标识。 */
  readonly id: string;
  /** 成员名：团里的哪个位置。 */
  readonly member: string;
  /** 它用的是哪位专家的本事。同一个专家可以出现在两个位置上，因此两个字段都要。 */
  readonly expert: string;
  /**
   * 这一位干的是哪条工作项。**同样不上屏**——它的用处是把黑板上那条结论认回来：
   * 留言的主题就是工作项标识（`composition/member.ts` 的 `postToBoard`）。
   */
  readonly workItemId: string | undefined;
  /** 交给它的任务；收尾之后这里是它的结论摘要（投影就是这么覆盖的）。 */
  readonly task: string;
  readonly status: string;
}

/**
 * 团里跑起来的成员们。
 *
 * 为什么从转录行取而不另外拉一份：成员的起、状态、报告三种事件已经在投影里合成了行
 * （`applyMember`），再拉一次就有了两份可能不一致的真相——而它们会在同一屏上并排显示。
 *
 * **只认 `member` 行**：拿子代理行兜底的话，名册又会变回"一堆在跑的东西"。
 */
/**
 * **写下这条留言的那个人**是谁。
 *
 * 黑板上那条 `by` 是**成员名**（`composition/member.ts` 的 `postToBoard` 写的就是
 * `input.member`），不是专家标识。拿它去查专家表，撞上内置专家 id 的成员名
 * （`reviewer` / `writer` 这种，英文团队里再常见不过）当场分裂成两个人：名册上写
 * 「reviewer」一种颜色，同一张卡下半截的落款写「审阅员」另一种颜色。
 *
 * 名册里查得到就跟着那一位走（同名同色同图标）；查不到的（团长自己写的那些）
 * 按名字定色、名字原样显示，**不去专家表里认亲**——重名只是重名。
 */
export function signerIdentityOf(by: string, members: readonly TeamMemberRow[]): AgentIdentity {
  const member = members.find((row) => row.member === by);
  return memberIdentityOf(by, member?.expert ?? '');
}

export function membersOf(rows: readonly GuiRow[]): readonly TeamMemberRow[] {
  return rows
    .filter((row) => row.kind === 'member')
    .map((row) => ({
      id: row.id,
      member: row.name ?? '',
      expert: row.expert ?? '',
      workItemId: workItemIdOfRow(row.id),
      task: row.preview ?? '',
      status: row.status ?? 'running',
    }));
}
