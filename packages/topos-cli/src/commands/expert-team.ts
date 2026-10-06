/**
 * 这一次运行**由谁来干**：专家来源与团队身份，两样都从工作区资产里解析出来。
 *
 * 从 `runtime.ts` 里搬出来的，理由是它撞了 500 行上限——而这两个函数恰好是同一件
 * 事的两半：把盘上的资产变成"这一次装配认的那批人"。装配点本身仍然只有
 * `runtime.ts` 一处，这里不 `createAgent`、不碰接缝。
 */
import {
  expertDefinitionsOf,
  expertsWithPlugins,
  type AgentDefinition,
  type ExpertPackageCollection,
  type ExpertSource,
  type KernelPluginExpertContribution,
  type LoadedExpertPackage,
  type WorkspaceContext,
} from '@topos/core';
import { builtinExpertPackages } from '@topos/experts';
import {
  assertTeamMembersExist,
  expertPackageTeams,
  overlayTeams,
  type TeamRuntimeConfig,
} from '@topos/plugin-team';
import { createNodeTeamSource } from '@topos/plugin-team/node';

import { ENV_KEYS, type EnvTable } from './config.js';
import { EXPERT_PACKAGE_DEFAULTS } from './expert-package-defaults.js';

/**
 * **随仓预制的那批专家包，按进程读一次。**
 *
 * `expertSuiteOf` 是按轮调的（`capabilitiesOf` 在每一轮里算一次工具面），而这批资产
 * 随包发布、进程内不会变。不记这一份的后果只是每轮多读三十来个文件，但那是白读的。
 *
 * **承诺记下来而不是结果**：两轮并发时先记结果会各读一遍。
 */
let builtinPackages: Promise<ExpertPackageCollection> | undefined;

/**
 * 它们**不过授信账本**——理由整段写在 `@topos/experts` 的文件头（随包发布的字节与
 * `@topos/core/assets/experts/*.json` 同一个信任级；账本防的那条物理路径在安装包里
 * 不成立；纯数据不进加载链）。内容闸一条都没免：清单与正文仍走同两个闸集解析器，
 * 工具面仍由本宿主的 `EXPERT_PACKAGE_DEFAULTS` 给。
 *
 * **两个组合根这一条必须一样**：桌面有而命令行没有的话，同一批资产在两处会给出不同
 * 的专家清单，而没有任何一处说得出为什么（`topos-expert-market` 已知口子 ② 记的正是
 * 这类不对称）。
 */
function builtinExpertsOf(): Promise<ExpertPackageCollection> {
  builtinPackages ??= builtinExpertPackages(EXPERT_PACKAGE_DEFAULTS);
  return builtinPackages;
}

/**
 * 这一次装配面对的那批专家：**一个来源，一份由它算出来的清单**。
 *
 * 两样绑在一个对象里而不是各传各的，是因为它们必须来自**同一个来源对象**。
 * 分头算的失败形态不响：清单里列着一个名字，`subagent_start` 却取不到它，
 * 模型于是照着一份不作数的清单派人。
 */
export interface ExpertSuite {
  readonly source: ExpertSource;
  /** 插件本轮投影所面对的专家包；平台只转交，不解释包内领域字段。 */
  readonly packages: readonly LoadedExpertPackage[];
  /**
   * 这一次有多少位专家。**是一个数，不是那份名单。**
   *
   * 名单从前整份进系统提示词（实测 7,762 字符 / 每轮必发），现在改由
   * `subagent_experts` 按需取；提示词那一节只留一句带数量与入口的指针。
   * 数从 `source` 自己数——与那份名单同一个来源，不会出现"报了 35 位、派得动的只有 8 位"。
   */
  readonly count: number;
  /**
   * 专家包带来的那些**正文**，按专家名索引。
   *
   * 与 `source` 同一个理由绑在一起：它们必须来自同一批包。分头算的失败形态是
   * 「清单里派得动它，而它跑起来用的是宿主的人格」——两处都不响。
   */
  readonly definitions: ReadonlyMap<string, AgentDefinition>;
}

/**
 * 叠出这一次的专家来源：**工作区 > 用户级 > 包自带 > 内核插件**。
 *
 * 前三层由 core 的 `openWorkspaceContext` 叠好（`workspace.experts`），这里只把
 * 插件那一层叠在最下面——顺序与撞车的处置写在 `composition/plugin-experts.ts` 上，
 * 两个组合根共用那一份，不在这里另判一遍。
 *
 * **这一行就是「插件的专家真能被召唤」的落点**：注册面收下来的东西若不叠进这条链，
 * 插件页上照样有它、卡片上照样念它的名字，而模型手上一个都没有——那正是本轮评审
 * 点破的那个假判据。
 */
export async function expertSuiteOf(
  workspace: WorkspaceContext,
  pluginExperts: readonly KernelPluginExpertContribution[],
  catalogExperts?: ExpertSource,
): Promise<ExpertSuite> {
  const builtin = await builtinExpertsOf();
  /*
   * **预制的排在插件之前**：它们的名字在清单里领先；真撞名时 `pluginLayer` 会抛
   * （`PLUGIN_EXPERT_SHADOWED`），谁都顶不掉谁。
   */
  const source = expertsWithPlugins(workspace.experts, [
    ...builtin.expertSources,
    ...pluginExperts,
    ...(catalogExperts === undefined
      ? []
      : [{ pluginId: '@topos/runtime-catalog', source: catalogExperts }]),
  ]);
  return {
    source,
    packages: builtin.packages,
    count: (await source.list()).length,
    /*
     * 正文只从**包**来：`ExpertSource` 那条路吐的是 `ExpertConfig` 的文本，而正文不在
     * `ExpertConfig` 上、也不该在（core 的 `expert/types.ts`：配置是数据不是代码）。
     * 插件带来的专家包今天还没接进这一侧（已知口子 ②），它们的正文因此也还没有。
     */
    definitions: expertDefinitionsOf(builtin.packages),
  };
}

/**
 * 团队身份：**点名才有，且必须读得出来**。
 *
 * 角色固定是 `leader`：命令行前面坐着的是那个下命令的人。给 `member` 会连带
 * 禁用子代理（编排权的定义本身），而那不是这个宿主要表达的意思。
 */
export async function teamSuiteOf(
  workspace: WorkspaceContext,
  env: EnvTable,
  /**
   * 校验成员身份用的那份来源。**必须是这次真正装上的那一个**（含插件贡献的），
   * 否则一个成员写着插件带来的专家名时会被判成"没有这个专家"，而它明明在。
   */
  experts: ExpertSource,
): Promise<TeamRuntimeConfig | undefined> {
  const name = env[ENV_KEYS.team]?.trim();
  if (name === undefined || name === '') {
    return undefined;
  }
  /*
   * 团队来源在这里现造：**工作区自己写的那些盖过随仓预制的那些**。
   *
   * 随仓预制的那一层此前是 `createBuiltinTeams()`（三份 `TEAM.md`），现在是
   * `@topos/experts` 里那三个 `expertType: team` 的包——它们与那三份 `TEAM.md`
   * 本来就是同一批团队的两个版本（`topos-expert-market` 口子 ⑭），用户的裁决是
   * 以 workbuddy 那套为准。团章因此是主理人的正文。
   *
   * **两个组合根这一条必须一样**：桌面那边的落点是 `host/src/team-source.ts`。
   * 一处有一处没有的话，同一批资产在两处会给出不同的团队清单，而没有任何一处
   * 说得出为什么（已知口子 ② 记的正是这类不对称）。
   */
  const builtin = await builtinExpertsOf();
  const teams = overlayTeams(
    createNodeTeamSource({ dir: workspace.scope.paths.teams }),
    expertPackageTeams(builtin.packages.map((one) => one.roster)),
  );
  const config = await teams.load(name);
  if (config === null) {
    const available = await teams.list();
    throw new Error(
      `没有名为 ${name} 的团队。${
        available.length === 0
          ? `这个工作区里一个团队都没有登记（放在 ${workspace.scope.paths.teams} 下）。`
          : `已登记的是：${available.join(' / ')}。`
      }`,
    );
  }
  /*
   * 成员引用了不存在的专家绝不能静默通过：那样召集出来的团队会少一个人，
   * 而少的那个人负责的活会安静地没人干。
   *
   * **不查团长**（`assertTeamMembersExist` 而不是 `assertTeamExpertsExist`）：
   * 专家团包的团长是被召唤的那一位，`dispatchableOf` 刻意不把他放进 `ExpertSource`，
   * 拿他去查必然查不到。完整那一条留给 `team_create`，理由整段写在那个函数上。
   */
  assertTeamMembersExist(config, await experts.list());
  // `experts` 交下去而不是让成员执行体自己去 `workspace.experts` 取：那一层不含
  // 插件与专家包贡献的成员（理由整段写在 `TeamRuntimeConfig.experts` 上）。
  return { actor: { team: name, role: 'leader' }, config, experts };
}
