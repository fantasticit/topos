/**
 * `@topos/plugin-team/node` —— 团队来源的 Node 实现。
 *
 * **与主入口分开**，与 `@topos/plugin-workflow/node` 同一条理由：主入口是纯逻辑
 * （解析、编排权、黑板、成员执行体），这一半碰盘。分开之后，一个把团队配置存在
 * 别处（数据库、远端）的宿主可以只引主入口，自己实现 `TeamSource`。
 *
 * 目录布局（`<ws>/teams/<name>/TEAM.md`）仍由 `@topos/core` 的 `WorkspacePaths.teams`
 * 给出——那是运行时的地基，本插件没装的时候那条路径照样存在，宿主的资产面读的就是它。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { TeamSource } from '../types.js';

import { createNodeTeamSource } from './source.js';

export { createNodeTeamSource, TEAM_FILE_NAME, type NodeTeamSourceOptions } from './source.js';

/**
 * 包自带的团队所在目录。
 *
 * 从本模块位置回推包根：`src/node/` 与 `dist/node/` 到包根都是两级，源码跑测试与
 * 产物跑生产因此指向同一个 `assets/`。目录随包发布（`package.json` 的 `files` 含它）
 * ——**不进 files 就等于装了包却一个团队都没有**，而那不会报错，只会让清单是空的。
 *
 * 它此前是 core 的 `BUILTIN_TEAMS_DIR`。搬过来的判据与技能那一条一字不差：
 * 资产要与**唯一的加载器**同包，否则"内置的从哪来"就有了两个答案。
 */
export const BUILTIN_TEAMS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'assets',
  'teams',
);

export function createBuiltinTeams(): TeamSource {
  return createNodeTeamSource({ dir: BUILTIN_TEAMS_DIR });
}
