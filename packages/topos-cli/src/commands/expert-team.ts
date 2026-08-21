/**
 * 这一次运行**由谁来干**：专家来源与团队身份，两样都从工作区资产里解析出来。
 *
 * 从 `runtime.ts` 里搬出来的，理由是它撞了 500 行上限——而这两个函数恰好是同一件
 * 事的两半：把盘上的资产变成"这一次装配认的那批人"。装配点本身仍然只有
 * `runtime.ts` 一处，这里不 `createAgent`、不碰接缝。
 */
import {
  expertCatalogOf,
  expertsWithPlugins,
  overlaySource,
  type ExpertSource,
  type KernelPluginExpertContribution,
  type WorkspaceContext,
} from '@topos/core';
import {
  assertTeamExpertsExist,
  parseTeamConfig,
  type TeamRuntimeConfig,
} from '@topos/plugin-team';
import { createBuiltinTeams, createNodeTeamSource } from '@topos/plugin-team/node';

import { ENV_KEYS, type EnvTable } from './config.js';

/**
 * 这一次装配面对的那批专家：**一个来源，一份由它算出来的清单**。
 *
 * 两样绑在一个对象里而不是各传各的，是因为它们必须来自**同一个来源对象**。
 * 分头算的失败形态不响：清单里列着一个名字，`subagent_start` 却取不到它，
 * 模型于是照着一份不作数的清单派人。
 */
export interface ExpertSuite {
  readonly source: ExpertSource;
  readonly catalog: string;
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
): Promise<ExpertSuite> {
  const source = expertsWithPlugins(workspace.experts, pluginExperts);
  return { source, catalog: await expertCatalogOf(source) };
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
   * 团队来源在这里现造：工作区里那些盖过包自带的那些。它此前是
   * `WorkspaceContext.teams` 一个硬字段，而团队已经外置——留着那个字段等于让 core
   * 为了一个插件的资产去认识它的类型（流程外置时走的是同一条路）。
   */
  const teams = overlaySource(
    createNodeTeamSource({ dir: workspace.scope.paths.teams }),
    createBuiltinTeams(),
  );
  const text = await teams.load(name);
  if (text === null) {
    const available = await teams.list();
    throw new Error(
      `没有名为 ${name} 的团队。${
        available.length === 0
          ? `这个工作区里一个团队都没有登记（放在 ${workspace.scope.paths.teams} 下）。`
          : `已登记的是：${available.join(' / ')}。`
      }`,
    );
  }
  const config = parseTeamConfig(text, name);
  // 引用了不存在的专家绝不能静默通过：那样召集出来的团队会少一个人，
  // 而少的那个人负责的活会安静地没人干。
  assertTeamExpertsExist(config, await experts.list());
  return { actor: { team: name, role: 'leader' }, config };
}
