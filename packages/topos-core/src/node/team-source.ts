/**
 * `TeamSource` 的 Node 实现：团队配置来自 `<workspace>/teams/<name>/TEAM.md`。
 *
 * 与本层其余适配器同规矩——只做最薄的转接，**不解析、不校验**。校验留在
 * `src/team/parse.ts`：换成从数据库或插件清单取团队时，那一份一行都不用改。
 *
 * 三处看起来像判定的地方，必须说明：
 *
 *  1. **团队名要过安全片段校验。** 一个没被拦住的 `../../` 会让「按名取团队」变成
 *     「按路径读任意文件」，而团队名来自模型的一次召集。校验直接复用
 *     `src/scope/paths.ts` 那一份实现，不在这里另写——两套路径判定必然漂移。
 *  2. **目录不存在返回空表 / null，而不是抛错。**「这个工作区还没有团队」是**正常状态**；
 *     抛错只会让一个新建的工作区连一次任务都跑不起来。真正的 fail-closed 在上一层：
 *     拿不到配置就没有团队，而不是拿到一个默认团队。
 *  3. **只有 `list` / `load`，没有任何写入口。** 团队由用户编排、可版本化、可审计，
 *     运行时不写它——"新建团队"这条路径在这里就不存在（tasks 4.2 的审计点）。
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { isSafePathSegment } from '../scope/paths.js';
import type { TeamName, TeamSource } from '../team/types.js';

/** 团队配置的固定文件名（design 的 AGENT_HOME 布局：`teams/<name>/TEAM.md`）。 */
export const TEAM_FILE_NAME = 'TEAM.md';

export interface NodeTeamSourceOptions {
  /** 团队根目录，通常是 `WorkspacePaths.teams`。 */
  readonly dir: string;
}

async function isFile(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isFile();
  } catch {
    return false;
  }
}

export function createNodeTeamSource(options: NodeTeamSourceOptions): TeamSource {
  return Object.freeze({
    async load(name: TeamName): Promise<string | null> {
      if (!isSafePathSegment(name)) {
        return null;
      }
      try {
        return await readFile(path.join(options.dir, name, TEAM_FILE_NAME), 'utf8');
      } catch {
        // 「没有这个团队」与「这份配置读不出来」在调用方那一侧的处置是同一个：
        // 报「没有这个团队」并列出可选项。区分二者要多一种失败形态，
        // 而没有任何调用方能拿它做出不同的决定。
        return null;
      }
    },

    async list(): Promise<readonly TeamName[]> {
      let entries;
      try {
        entries = await readdir(options.dir, { withFileTypes: true });
      } catch {
        return [];
      }
      const names = await Promise.all(
        entries.map(async (entry) =>
          entry.isDirectory() &&
          isSafePathSegment(entry.name) &&
          (await isFile(path.join(options.dir, entry.name, TEAM_FILE_NAME)))
            ? [entry.name]
            : [],
        ),
      );
      return names.flat().sort();
    },
  });
}
