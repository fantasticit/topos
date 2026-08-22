/**
 * 这个工作区的**团队来源**：工作区里那些盖过随仓预制的那些。
 *
 * ## 随仓预制的团队现在住在专家包里，不再是 `TEAM.md`
 *
 * 本包此前叠的是 `@topos/plugin-team` 的 `createBuiltinTeams()`——三份随包发布的
 * `TEAM.md`。它们与 `@topos/experts` 里那三个专家团包**是同一批团队的两个版本**，
 * 各有各缺的那一半（`topos-expert-market` 已知口子 ⑭）。用户的裁决是以 workbuddy
 * 那套为准，于是 `TEAM.md` 那三份退役，随仓预制的团队只剩专家包一种表示：
 * 团章是主理人的正文，成员表是 `teamInfo.memberAgents` 加清单里的 `members[]`。
 *
 * **`<ws>/teams/<名>/TEAM.md` 留着**，而且仍然盖在上面：那是用户与 `team_create`
 * 手写一个团队的落点，不是"预制的团队用什么表示"这个问题的答案。
 *
 * ## 为什么它在宿主这里，而不是 `WorkspaceContext.teams`
 *
 * 团队搬去了 `@topos/plugin-team`，而 `WorkspaceContext` 是 core 的类型——留一个
 * `teams: TeamSource` 硬字段等于让 core 为了一个插件的资产去认识它的类型。
 * 流程那一块外置时已经走过同一条路（`WorkspaceContext.workflows` 当时就删掉了）。
 *
 * **目录布局仍是 core 的**：`workspace.scope.paths.teams`（`<ws>/teams/`）是运行时的
 * 地基，插件没装的时候那条路径照样存在。搬走的是"怎么解释这个目录"，不是"它在哪"。
 *
 * ## 为什么预制那一批按进程记一份、而 `teamSourceOf` 仍然是同步的
 *
 * 读那批包要碰盘（十五个目录、三十份正文），而它们随包发布、进程内不会变。
 * 承诺记在模块级，**记的是承诺不是结果**——两轮并发时先记结果会各读一遍。
 *
 * `teamSourceOf` 因此不必变成 `async`：`TeamSource` 的两个方法本来就是异步的，
 * 在它们里边 `await` 那个承诺即可。改成 `async` 会让三个调用点各加一个 `await`，
 * 而那三处有两处不是本刀的文件。
 */
import type { WorkspaceContext } from '@topos/core';
import { builtinExpertPackages } from '@topos/experts';
import {
  expertPackageTeams,
  overlayTeams,
  type TeamConfig,
  type TeamName,
  type TeamSource,
} from '@topos/plugin-team';
import { createNodeTeamSource, TEAM_FILE_NAME } from '@topos/plugin-team/node';

import { EXPERT_PACKAGE_DEFAULTS } from './expert-package-defaults.js';

const sources = new WeakMap<WorkspaceContext, TeamSource>();

/**
 * 随仓预制的那批专家团，按进程读一次。
 *
 * **不过授信账本**，理由整段写在 `@topos/experts` 的文件头（随包发布的字节；账本防的
 * 物理路径在安装包里不成立；纯数据不进加载链）。内容闸一条都没免：清单过
 * `parseExpertPackage`、正文过 `parseAgentDefinition`、翻成团队过 `teamFromExpertPackage`。
 *
 * **坏一个不让其余从列表上消失**：`collectExpertPackages` 把读不出来的那个放进
 * `rejected`，这里只拿 `packages`——一份坏掉的清单不该让另外十四个包一起消失。
 */
let builtinTeams: Promise<TeamSource> | undefined;

function builtinTeamsOf(): Promise<TeamSource> {
  builtinTeams ??= builtinExpertPackages(EXPERT_PACKAGE_DEFAULTS).then((collection) =>
    expertPackageTeams(collection.packages.map((one) => one.roster)),
  );
  return builtinTeams;
}

/** 把「先 await 那批包」包成一个 `TeamSource`，好让 {@link teamSourceOf} 保持同步。 */
const BUILTIN: TeamSource = Object.freeze({
  async list(): Promise<readonly TeamName[]> {
    return (await builtinTeamsOf()).list();
  },
  async load(name: TeamName): Promise<TeamConfig | null> {
    return (await builtinTeamsOf()).load(name);
  },
});

/**
 * 按工作区记一份。
 *
 * 叠加来源是一个纯装饰，造两份行为逐字相同——但它每次都要新建 Node 来源对象，
 * 而 `team-rpc.ts` 与 `run-driver.ts` 在一次会话里会各问好几遍。记一份是省事，
 * 不是同一性要求：这一点与工作项存储那条**恰好相反**，写在这里免得下一个人以为
 * 两者同源。
 */
/**
 * 「没有这个团队」该跟用户说什么。**只许有一处**——此前 `run-wiring.ts` 与
 * `team-rpc.ts` 各抄了一遍，逐字相同。
 *
 * 一个都没有的那一档此前写的是「请先在『团队』中创建一个」，而界面上根本没有那个
 * 动作：`TeamCatalog.tsx` 只列不建，「插件 → 团队」那个页签在一个团队都没有时压根
 * 不出现（`AppPanes.tsx` 按 `teams.length > 0` 点亮）。照着那句话走的人只会撞墙。
 *
 * 今天真正建得出团队的路只有两条：让模型调 `team_create`（用户在对话里说清要谁），
 * 或自己在 `<工作区>/teams/<团队名>/TEAM.md` 写一份。这句话说的就是这两条。
 */
export function teamNotFoundMessage(name: string, available: readonly string[]): string {
  const tail =
    available.length === 0
      ? '当前工作区尚未登记任何团队。可在对话中说明您需要的团队与成员，让助手代为创建；' +
        `也可自行在工作区的 teams/<团队名>/${TEAM_FILE_NAME} 中写一份。`
      : `请改用已登记的团队之一：${available.join(' / ')}。`;
  return `没有名为 ${name} 的团队，无法继续。${tail}`;
}

export function teamSourceOf(workspace: WorkspaceContext): TeamSource {
  const hit = sources.get(workspace);
  if (hit !== undefined) {
    return hit;
  }
  const made = overlayTeams(createNodeTeamSource({ dir: workspace.scope.paths.teams }), BUILTIN);
  sources.set(workspace, made);
  return made;
}
