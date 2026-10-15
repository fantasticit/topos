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
 * 团队那一节要用的四个模板变量。
 *
 * 键写成**具名联合**而不是 `Record<string, string>`：`promptVarsOf` 要靠它做闭集的
 * 编译期穷举（少一个键、多一个键都编译不过），而一个开放的字符串键顶不住这件事。
 */
export type TeamPromptVars = Readonly<
  Record<'teamName' | 'teamCharter' | 'teamMemberCharter' | 'teamMembers', string>
>;

/**
 * 管理面那一节（`64-team-admin.md`）要用的两个模板变量：已登记的团队**名单**与专家**数量**。
 *
 * 团队名单从前只在 `team_start` 报「没有这个团队」时才列出来，事实已经在手里，直接写进节；
 * 团队数量小，写名字。专家**只报数**：与 `@topos/plugin-subagent` 的 `expertRoster` 同一条
 * 裁决——三十余位专家的名单每轮都发是七千多字符，而绝大多数轮次用不上，名字按需取：
 * `team_create` 的成员表或 leader 填了不存在的名字时，拒绝回执列出全部已登记的名字
 * （`parse.ts` 的 `assertNamesExist`）。
 */
export type TeamAdminPromptVars = Readonly<Record<'teamAdminTeams' | 'teamAdminExperts', string>>;

/**
 * **每位成员实际由谁在跑**，按稳定专家标识索引，值是一句给模型读的话
 * （「本机 Claude Code」「远程服务」…）。
 *
 * 由组合根填：运行方式是 `AgentProfile.runtime` 上的事实，而那份档案住在宿主那一侧
 * ——本包只认识团队配置。
 *
 * ## 为什么团长非知道不可
 *
 * 实测事故：面对一支含本机 Claude Code 与 Codex 的小队，团长看到的名单每行只有
 * 「名字 —— 稳定标识（可写）」。它据此判断不出这两位能不能联网、能不能跑命令，
 * 于是花了三十轮**自己**去抓网页，一条活都没派出去。往提示词里再加一句「必须派活」
 * 治不了这个：它缺的是事实，不是命令。
 *
 * **没有对应事实的成员不写这一格**：名单上多一句猜出来的话，比少一句更坏。
 */
export type MemberRuntimeLabels = Readonly<Record<string, string>>;

/**
 * 没有团队时那几个变量的值。
 *
 * **必须给**，不能省：`renderTemplate` 对缺变量是抛错（那是对的——把 `{{x}}` 原样
 * 发给模型更糟），而 `vars` 是无条件传的。给空串即可——`35-team.md` 整节由
 * `when: team` 控制，没有团队时它压根不渲染，这几个值不会被任何人读到。
 */
const EMPTY: TeamPromptVars = Object.freeze({
  teamName: '',
  teamCharter: '',
  teamMemberCharter: '',
  teamMembers: '',
});

/** 名单上「由谁在跑」那一格没有事实时写的话：没有档案的成员就在这个运行里跑。 */
const BUILTIN_RUNTIME_LABEL = '内置成员';

/**
 * 一个成员在名单里占的那一行，**每一格自解释**，节里不必再附一段格式说明：
 *
 * `- 成员名 —— 稳定专家标识；可写 / 不可写；本机 Claude Code，工作目录 X / 远程 Agent 服务 / 内置成员`
 *
 * 可写与不可写都写出来：成员缺省只读（与子代理同一条裁决），团长不知道这件事就会把要
 * 落盘的活派给一个只读的人——而那次失败发生在成员那一侧，团长只收到一句"失败了"。
 * 从前只标可写、靠节里一句「没标的就是不可写」解释，等于让格式说明替名单说话。
 */
function memberLine(member: TeamMember, runtimes: MemberRuntimeLabels): string {
  const writable = member.writable === true ? '可写' : '不可写';
  const runtime = runtimes[member.expert]?.trim();
  const where = runtime === undefined || runtime === '' ? BUILTIN_RUNTIME_LABEL : runtime;
  return `- ${member.name} —— ${member.expert}；${writable}；${where}`;
}

/** 名单为空时写的话。给空串会让 64 节里出现一个悬空的冒号。 */
const NONE_REGISTERED = '（尚未登记）';

function namesLine(names: readonly string[]): string {
  return names.length === 0 ? NONE_REGISTERED : names.join(' / ');
}

/**
 * 管理面那一节的模板变量。不给名单（没有管理面、或调用方没读到来源）即团队写
 * 「尚未登记」、专家写「0 位」——`64-team-admin.md` 没有管理面时不渲染，这两个值不会被
 * 任何人读到。
 */
export function teamAdminPromptVars(
  roster?: { readonly teams: readonly string[]; readonly experts: readonly string[] } | undefined,
): TeamAdminPromptVars {
  return Object.freeze({
    teamAdminTeams: namesLine(roster?.teams ?? []),
    teamAdminExperts: `${String(roster?.experts.length ?? 0)} 位`,
  });
}

/**
 * 团队那一节要用的模板变量。
 *
 * 不给团队即三个空串（见 `EMPTY`）。**成员名单必须给全**：编排权只认身份，而模型
 * 不知道名单就派不出活——「能不能指派」这条判定说得再准，它也只是在拦一个瞎猜的名字。
 */
export function teamPromptVars(
  config?: TeamConfig,
  runtimes: MemberRuntimeLabels = {},
): TeamPromptVars {
  if (config === undefined) {
    return EMPTY;
  }
  return Object.freeze({
    teamName: config.name,
    teamCharter: config.charter.trim(),
    teamMemberCharter: (config.memberCharter ?? config.charter).trim(),
    teamMembers: config.members.map((member) => memberLine(member, runtimes)).join('\n'),
  });
}
