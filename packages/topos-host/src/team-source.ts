/**
 * 这个工作区的**团队来源**：工作区里那些盖过包自带的那些。
 *
 * ## 为什么它在宿主这里，而不再是 `WorkspaceContext.teams`
 *
 * 团队搬去了 `@topos/plugin-team`，而 `WorkspaceContext` 是 core 的类型——留一个
 * `teams: TeamSource` 硬字段等于让 core 为了一个插件的资产去认识它的类型。
 * 流程那一块外置时已经走过同一条路（`WorkspaceContext.workflows` 当时就删掉了，
 * 来源改由组合根用 `createNodeWorkflowSource` 现造）。
 *
 * **目录布局仍是 core 的**：`workspace.scope.paths.teams`（`<ws>/teams/`）是运行时的
 * 地基，插件没装的时候那条路径照样存在——`control.ts` 的资产面读的就是它。
 * 搬走的是"怎么解释这个目录"，不是"这个目录在哪"。
 *
 * ## 为什么按工作区记一份
 *
 * 叠加来源是一个纯装饰（`overlaySource`），造两份行为逐字相同——但它每次都要新建两个
 * Node 来源对象，而 `team-rpc.ts` 与 `run-driver.ts` 在一次会话里会各问好几遍。
 * 记一份是省事，不是同一性要求：这一点与工作项存储那条**恰好相反**，
 * 写在这里免得下一个人以为两者同源。
 */
import { overlaySource, type WorkspaceContext } from '@topos/core';
import type { TeamSource } from '@topos/plugin-team';
import { createBuiltinTeams, createNodeTeamSource } from '@topos/plugin-team/node';

const sources = new WeakMap<WorkspaceContext, TeamSource>();

export function teamSourceOf(workspace: WorkspaceContext): TeamSource {
  const hit = sources.get(workspace);
  if (hit !== undefined) {
    return hit;
  }
  const made = overlaySource(
    createNodeTeamSource({ dir: workspace.scope.paths.teams }),
    createBuiltinTeams(),
  );
  sources.set(workspace, made);
  return made;
}
