/**
 * 一个**专家团包** → 一份 `TeamConfig`（`topos-expert-market` 口子 ⑭ 的了结）。
 *
 * ## 这个文件了结的是什么
 *
 * 上一轮重写了 `plugin-team/assets/teams/*`（团章 + 黑板 + 编排权，成员是无正文的
 * 配置卡），这一轮照抄了 `topos-experts/assets/*`（有正文，没有团章）。**同一个
 * 「产品战略团队」在仓里有两个版本，各有各缺的那一半，而没有任何一处代码知道它们
 * 是同一个团队。** 用户的裁决是：以 workbuddy 那套为准，`TEAM.md` 退役。
 *
 * 本文件是那句裁决的落点：它让**运行时那三样**（团章进提示词、黑板、编排权）
 * 接到**清单那一份**上，而不是让两份表示继续各活各的。
 *
 * ## 团章落在哪：主理人的正文
 *
 * **这是对着实物定的，不是推的。** `third/team/product-strategy-team/agents/
 * product-director.md` 开头就是：
 *
 * ```
 * # 产品战略团队 - 主理人
 * ## 方向明（Fang） · 产品舵手（Product Helmsman）
 * ## 团队成员          ← 一张 成员 / Agent ID / 专长 的表
 * ## 团队协作机制（铁律）  ← 「所有跨成员的信息流必须经主理人中转」
 * ## 标准工作流（SOP）
 * ```
 *
 * 目标、成员名单、协作纪律、失败形态——`TeamConfig.charter` 那段文档要求的东西
 * **一样不缺，而且写得比我们那三份 `TEAM.md` 细**。workbuddy 没有第二个地方放它。
 *
 * **顺带证明了 `TEAM.md` 装不下这份正文**：它有 `## 团队成员` 这样的二级标题，
 * 而 `parseTeamConfig` 的 `splitSections` 见到不认识的 `## 标题` 当场抛
 * （`team_create` 的入参说明也逐字写着「正文里要分小节就用三级标题」）。
 * 也就是说这两种表示**不是可以互转的两个写法**，是一个装得下、一个装不下。
 *
 * ## 三样东西在新形态里由谁表达
 *
 * | | 旧（`TEAM.md`） | 新（清单 + 正文） |
 * | --- | --- | --- |
 * | 团章 | `## 团章` 一节 | **主理人正文** |
 * | 团长 | `leader: <专家名>` | `teamInfo.leadAgent` |
 * | 成员 | `- 成员名: 专家名 [可写]` | `teamInfo.memberAgents[]` |
 * | 人名 / 职业 | `[人名: 析客] [职业: 需求分析师]` | `members[{id, name, profession}]` |
 * | 可写 | `[可写]` | **表达不出来 → 一律只读**，见下 |
 * | 团专属技能 | `skills:` | **不走这里**，走自带技能那条命名空间（第 5 步） |
 * | 团专属流程 | `workflows:` | 没有对应物，丢掉 |
 *
 * **成员名与专家名合一**：新形态里两者都是 agent 名。这不只是省一个字段——
 * `parse.ts` 里那整段 `memberNameHint`（「leader 要的是专家名，模型填了成员名」）
 * 防的那类错，在同一个命名空间下**从源头消失**。
 *
 * **可写一律为假，且这是结构性的**：清单里没有这一栏，于是"写权限要显式声明才有"
 * 这条从一句要记得守的纪律变成一件表达不出来的事。代价如实说：一个需要落盘的成员
 * 在新形态下配不出来，得由部署那一侧（`ExpertPackageDefaults`）回答——那与工具面
 * 由部署给是同一条裁决（`expert/roster.ts` 文件头）。
 */
import type { ExpertPackageRoster } from '@topos/core';

import {
  TeamError,
  type TeamConfig,
  type TeamMember,
  type TeamName,
  type TeamSource,
} from './types.js';

function invalid(message: string): TeamError {
  return new TeamError('team-invalid', message);
}

/**
 * 一位成员：**名字、专家名都是这个 agent 的名字**，人名与职业取自清单的 `members[]`。
 *
 * 清单没提这一位时两栏都**不给**，而不是给一个空串——回退（人名回退到职业、
 * 职业回退到成员名）只发生在 `display.ts` 一处，在这里填一遍就是第二处。
 */
function memberOf(name: string, roster: ExpertPackageRoster): TeamMember {
  const person = roster.manifest.people.get(name);
  return Object.freeze({
    name,
    expert: name,
    ...(person?.displayName === undefined ? {} : { displayName: person.displayName }),
    ...(person?.profession === undefined ? {} : { profession: person.profession }),
  });
}

/**
 * 把一个专家团包翻成一份团队配置。**读不出来就抛，不兜底**——与 `parseTeamConfig`
 * 同一条：兜底在这条路上的失败形态是团长与成员的界线当场消失。
 */
export function teamFromExpertPackage(roster: ExpertPackageRoster): TeamConfig {
  const { manifest } = roster;
  if (manifest.kind !== 'team') {
    // 一位专家没有团章、也没有成员。把它当团队装起来的结果是一块只有自己的黑板，
    // 和一条判不出归属的编排权——而两样都不会报错。
    throw invalid(
      `专家包 ${manifest.id} 声明的是 expertType: ${manifest.kind}，不是一个专家团；` +
        '一位专家没有团章、没有成员，装成团队只会得到一块只有自己的黑板',
    );
  }
  if (roster.members.length === 0) {
    throw invalid(`专家团 ${manifest.id} 的 teamInfo.memberAgents 是空的；那不是一个团队`);
  }
  const leadPerson = manifest.people.get(roster.lead.name);
  return Object.freeze({
    name: manifest.id,
    /*
     * **回退到主理人的 `description`，只此一处。** 清单那一栏是可选的（一份没写它
     * 的第三方包不该整个装不进来，理由在 `ExpertPackageManifest.description` 上），
     * 而 `TeamConfig.description` 是必填——它是团队清单里念给模型听的那一句。
     * 主理人那份由 `parseAgentDefinition` 保证非空，因此这条回退永远落得到地。
     */
    description: manifest.description ?? roster.lead.description,
    /*
     * **团章就是主理人的正文，一个字不改。**
     *
     * 它随后经 `teamPromptVars` 进 `{{teamCharter}}`、渲染进 `68-team.md`，
     * 整份落进 `system.prompt` 事件——「模型可见即已记录」那条因此自动满足，
     * 不必为团队另加一种事件（D4 那条裁决）。
     */
    charter: roster.lead.body,
    /*
     * 包里的 `charter` 是主理人整份正文，其中包含 work_create 等只属于主理人的调度
     * 手册。成员仍需共享团队目标，但不能把那份角色手册也当成自己的职责。包清单的
     * description 正是所有角色共享的团队使命；缺席时只给中性的团队归属与工作项约束，
     * 不能退回主理人的一句职责说明——那一格同样可能写着调度职责。
     * `TEAM.md` 来源没有这个覆盖值，成员仍会收到其完整团章。
     */
    memberCharter:
      manifest.description ??
      `你属于专家团 ${manifest.id}。共同目标与验收标准以当前正式工作项为准。`,
    leader: roster.lead.name,
    /*
     * **主理人的人名与职业也在清单里**（`members[]` 里 `role: lead` 那一行）。
     * 不落下来的话，团队详情最上面那一行会退回显示 `research-chief-editor` 这样的
     * 英文标识——`TEAM.md` 那一路只能从专家借的那条回退在这里借不到东西：
     * 包里的主理人根本不是 `<ws>/experts/*.json`。
     */
    ...(leadPerson?.displayName === undefined ? {} : { leaderDisplayName: leadPerson.displayName }),
    ...(leadPerson?.profession === undefined ? {} : { leaderProfession: leadPerson.profession }),
    members: Object.freeze(roster.members.map((one) => memberOf(one.name, roster))),
    ...(manifest.displayName === undefined ? {} : { displayName: manifest.displayName }),
    ...(manifest.displayDescription === undefined
      ? {}
      : { displayDescription: manifest.displayDescription }),
    ...(manifest.tags === undefined ? {} : { tags: manifest.tags }),
    ...(manifest.category === undefined ? {} : { category: manifest.category }),
  });
}

/**
 * 一批专家包 → 一个**只读**的团队来源。
 *
 * **只收 `expertType: team` 的那些**，其余一个字都不看：一位专家不是一个团队
 * （理由见 `teamFromExpertPackage` 里那句抛错）。
 *
 * **没有 `save`**，而这不是遗漏：随仓与插件带来的包是安装内容，写它要先改安装。
 * `team_create` 因此会如实报「这个来源不支持新建」，而不是让模型以为建好了。
 *
 * **构造时就翻译完**，不是每次 `load` 翻一遍：一份翻不出来的清单要在装配那一刻就炸，
 * 而不是等到用户点了那张卡片才炸（与 `expertPackageSource` 逐字同一条裁决）。
 */
export function expertPackageTeams(rosters: readonly ExpertPackageRoster[]): TeamSource {
  const teams = new Map<TeamName, TeamConfig>();
  for (const roster of rosters) {
    if (roster.manifest.kind !== 'team') {
      continue;
    }
    const config = teamFromExpertPackage(roster);
    if (!teams.has(config.name)) {
      /*
       * **先来的赢，且这与专家那一侧不矛盾**：真撞名时 `pluginLayer` 会抛
       * （`PLUGIN_EXPERT_SHADOWED`），也就是说真撞上时这张表根本轮不到被用。
       * 这里的顺序只是为了不让"取到哪一份"变成一件由 `Map` 的插入语义偷偷决定、
       * 而谁都说不出口的事。
       */
      teams.set(config.name, config);
    }
  }
  const names = Object.freeze([...teams.keys()].sort());
  return Object.freeze({
    async list(): Promise<readonly TeamName[]> {
      return names;
    },
    async load(name: TeamName): Promise<TeamConfig | null> {
      return teams.get(name) ?? null;
    },
  });
}

/**
 * 两个团队来源叠成一个：**前者盖过后者**。
 *
 * 为什么不用 core 的 `overlaySource`：那一份的类型约束是 `load` 吐 `string | null`
 * （它服务的是技能、专家、流程那几条文本来源）。团队来源已经改成吐 `TeamConfig`
 * （理由见 `types.ts` 的 `TeamSource`），套不进去。**这十来行不是重复那一份**，
 * 是同一条语义在另一个返回类型上的实现；把 core 那份泛化成"任意 load"只会让
 * 它那条 `dirOf` 跟着正文的胜者走的裁决没地方待。
 *
 * `save` 跟着 `primary` 走：新建的团队落在工作区里，不落进安装目录。
 */
export function overlayTeams(primary: TeamSource, fallback: TeamSource): TeamSource {
  return Object.freeze({
    ...primary,
    async load(name: TeamName): Promise<TeamConfig | null> {
      return (await primary.load(name)) ?? (await fallback.load(name));
    },
    async list(): Promise<readonly TeamName[]> {
      const [own, builtin] = await Promise.all([primary.list(), fallback.list()]);
      return Object.freeze([...new Set([...own, ...builtin])]);
    },
  });
}
