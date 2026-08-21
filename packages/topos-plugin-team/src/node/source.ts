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
 *  3. **`save` 写的是文本，一个字都不解析。** 这里曾经写着"没有任何写入口"，
 *     理由是"团队由用户编排"。`topos-team-runtime` 改了这一条：`team_create` 让模型
 *     也能写一份阵容。**改的不是那条裁决**——团队仍然是一份落盘的、可版本化可 diff 的
 *     文本，产出 `TeamConfig` 的入口仍然只有 `parseTeamConfig`；改的是"这份文本只能由
 *     人写"。于是审计点跟着挪：不再是"没有写入口"，而是"写入口写的是文本"。
 *
 *     写路径的名字校验比读路径更要紧：读错顶多泄漏一份文件，写错是**覆盖**一份文件。
 *     因此这里的非法名字**抛错**，而 `load` 的非法名字只是返回 `null`——两者的正确
 *     兜底方向相反："这个团队不存在"是一种正常答案，"我把你要的名字改了改然后写了"不是。
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { isSafePathSegment } from '@topos/core';
import { writeFileAtomic } from '@topos/core/extension';

import { TeamError, type TeamName, type TeamSource } from '../types.js';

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

    /**
     * 落一份团队配置的文本。**不解析、不校验内容**——合不合法由 `team/parse.ts` 判。
     *
     * 非法名字**抛错**，与 `load` 的返回 `null` 相反：那两处的正确兜底方向本来就不同。
     * "这个团队不存在"是一种正常答案；"我把你要的名字改了改然后写了"不是。
     *
     * 写入走与 `DocStore` 同一份原子替换：截断式覆写在进程被杀时会留下半截文件，
     * 而一份半截的 `TEAM.md` 意味着团长与成员的界线当场消失。
     */
    async save(name: TeamName, text: string): Promise<void> {
      if (!isSafePathSegment(name)) {
        throw new TeamError(
          'team-invalid',
          `团队名 ${JSON.stringify(name)} 不合法：不得含路径分隔符或首尾空白——` +
            `一个没被拦住的 ../ 在写这一侧是覆盖任意文件，不只是读到它`,
        );
      }
      await writeFileAtomic(path.join(options.dir, name, TEAM_FILE_NAME), text);
    },
  });
}
