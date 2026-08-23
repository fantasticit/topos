/**
 * 组合根 · **把团章送进系统提示词**。
 *
 * ## 为什么需要这个模块
 *
 * `TeamConfig.charter` 的文档写着它是「唯一的共享真相（目标与验收标准）……只有这一段
 * 是所有人共享的前提」，`topos-team-runtime` 的 proposal 也把「团章进系统提示词」
 * 列为团队三样之一（另两样是黑板工具与编排权闸门）。
 *
 * **而这条一直没兑现。** 实测：用户选了 `review-board`、`team.json` 落盘正确、
 * `35-team.md` 也装上了——但那一节是**静态通则**（"你在一个团队里工作"、黑板怎么用），
 * 一个字都没提这个团队的目标、验收标准与成员名单。`charter` 被 `parseTeamConfig`
 * 解析出来、存进 `TeamConfig`，然后全仓没有任何消费者。
 *
 * 用户看到的现象是「选了团队但它没照团队的方式干活」：模型拿到了黑板与闸门，
 * 却不知道自己在哪个团队、要达成什么、能把活派给谁——于是它按单人模式继续干。
 *
 * ## 为什么走模板变量，而不是在装配时拼字符串
 *
 * 「模型可见即已记录」：凡进入模型请求的东西都必须能从会话日志重建，**投影不得凭空
 * 拼接**。提示词节的模板变量走的是既有那条路（`skillCatalog` / `expertCatalog` /
 * `workspaceRoot` 都是这么进去的），渲染结果整份落进 `system.prompt` 事件，重放时
 * 一字不差。在别处拼一段再塞进去，就没有这个保证了。
 */
import type { TeamConfig, TeamMember } from './types.js';

/**
 * 团队那一节要用的三个模板变量。
 *
 * 键写成**具名联合**而不是 `Record<string, string>`：`promptVarsOf` 要靠它做闭集的
 * 编译期穷举（少一个键、多一个键都编译不过），而一个开放的字符串键顶不住这件事。
 */
export type TeamPromptVars = Readonly<Record<'teamName' | 'teamCharter' | 'teamMembers', string>>;

/**
 * 没有团队时那几个变量的值。
 *
 * **必须给**，不能省：`renderTemplate` 对缺变量是抛错（那是对的——把 `{{x}}` 原样
 * 发给模型更糟），而 `vars` 是无条件传的。给空串即可——`35-team.md` 整节由
 * `when: team` 控制，没有团队时它压根不渲染，这几个值不会被任何人读到。
 */
const EMPTY: TeamPromptVars = Object.freeze({ teamName: '', teamCharter: '', teamMembers: '' });

/**
 * 一个成员在名单里占的那一行。
 *
 * **可写要标出来**：成员缺省只读（与子代理同一条裁决），团长不知道这件事就会把要落盘
 * 的活派给一个只读的人——而那次失败发生在成员那一侧，团长只收到一句"失败了"。
 * 只读的**不标**：一屏名单里每行都挂一个「只读」，真正例外的那个反而不显眼了。
 */
function memberLine(member: TeamMember): string {
  const writable = member.writable === true ? '（可写）' : '';
  return `- ${member.name} —— ${member.expert}${writable}`;
}

/**
 * 团队那一节要用的模板变量。
 *
 * 不给团队即三个空串（见 `EMPTY`）。**成员名单必须给全**：编排权只认身份，而模型
 * 不知道名单就派不出活——「能不能指派」这条判定说得再准，它也只是在拦一个瞎猜的名字。
 */
export function teamPromptVars(config?: TeamConfig): TeamPromptVars {
  if (config === undefined) {
    return EMPTY;
  }
  return Object.freeze({
    teamName: config.name,
    teamCharter: config.charter.trim(),
    teamMembers: config.members.map(memberLine).join('\n'),
  });
}
