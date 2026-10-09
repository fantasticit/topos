import { workItemIdOfRow } from '@/features/conversation/model/transcript/transcript-member.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { memberIdentityOf, type AgentIdentity } from '@/shared/lib/agent-identity.js';
import type { MemberExecutionRuntime } from '@topos/plugin-team/browser';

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
  /**
   * **派活指令的原文**，起手那一帧记下、后续任何一帧都不覆盖（`GuiRow.workTitle`）。
   *
   * 与上面那一栏分开的理由就在那一栏的契约里：它收场之后要让位给结论，而"当初派的是
   * 什么活"在事后回看时仍然要答得出。卡上摆的是它的第一行，原文进展开区。
   */
  readonly workTitle?: string | undefined;
  readonly status: string;
  /** 本次执行的事实来源，不是团队配置里的预期来源。 */
  readonly execution?: MemberExecutionRuntime | undefined;
  /**
   * **非正常收尾的原因**（协议 `member.status.reason`）。
   *
   * 与 `status` 分开、也与 `task` 分开：`status` 回答"它怎么收的尾"（闭集），这一句
   * 回答"为什么"（开集，只有人读得懂），而 `task` 那一栏在跑砸时按定义是空的——
   * 没有它，一张写着「失败」的卡上一个字都说不出原因。
   *
   * **缺席与空串是两件事**，因此这里是 `string | undefined` 而不是 `string`：
   * 上游没说 / 上游明确无可奉告，处置完全不同（见 `GuiRow.reason`）。
   */
  readonly reason?: string | undefined;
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
      ...(row.workTitle === undefined ? {} : { workTitle: row.workTitle }),
      status: row.status ?? 'running',
      ...(row.execution === undefined ? {} : { execution: row.execution }),
      // 缺席就**不写这个键**：`row.reason ?? ''` 会把"没说"与"说了一句空话"合成一类。
      ...(row.reason === undefined ? {} : { reason: row.reason }),
    }));
}
