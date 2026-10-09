/**
 * `TeamSource` 的 Node 实现：团队配置来自 `<workspace>/teams/<name>/TEAM.md`。
 *
 * ## 它现在是 `TEAM.md` 这条路的**唯一**居所
 *
 * 随仓预制的三个团队搬去了专家包（`@topos/experts` 的 `expertType: team` 那三个），
 * 因为主理人的正文装不进 `TEAM.md`（论证见 `from-package.ts` 的文件头）。留下的
 * `TEAM.md` 只服务一件事：**用户或 `team_create` 在这个工作区里手写的团队**。
 *
 * 于是解析搬进了本模块。原来那条「只做最薄的转接、不解析」的规矩是跟着
 * 「`TeamSource` 吐文本」来的，而那个接口已经改成吐配置——**「怎么读出来」正是
 * 一个来源自己的事**，专家包那一路读的是清单加正文，这一路读的是一份 md。
 * 判定本身仍然只有一处（`parseTeamConfig`），本模块一个字都不自己判。
 *
 * 三处看起来像判定的地方，必须说明：
 *
 *  1. **团队名要过安全片段校验。** 一个没被拦住的 `../../` 会让「按名取团队」变成
 *     「按路径读任意文件」，而团队名来自模型的一次召集。校验直接复用
 *     `src/scope/paths.ts` 那一份实现，不在这里另写——两套路径判定必然漂移。
 *  2. **目录不存在返回空表 / null，而不是抛错。**「这个工作区还没有团队」是**正常状态**；
 *     抛错只会让一个新建的工作区连一次任务都跑不起来。真正的 fail-closed 在上一层：
 *     拿不到配置就没有团队，而不是拿到一个默认团队。
 *  3. **`save` 收配置、由本模块序列化。** 这里曾经写着"没有任何写入口"，理由是
 *     "团队由用户编排"。`topos-team-runtime` 改了这一条：`team_create` 让模型也能写
 *     一份阵容。**改的不是那条裁决**——团队仍然是一份落盘的、可版本化可 diff 的
 *     文本；改的是"这份文本只能由人写"。序列化收在这里而不是让调用方做，
 *     是因为「这份文本长什么样」只该有一个答案。
 *
 *     写路径的名字校验比读路径更要紧：读错顶多泄漏一份文件，写错是**覆盖**一份文件。
 *     因此这里的非法名字**抛错**，而 `load` 的非法名字只是返回 `null`——两者的正确
 *     兜底方向相反："这个团队不存在"是一种正常答案，"我把你要的名字改了改然后写了"不是。
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { isSafePathSegment } from '@topos/core';
import { writeFileAtomic } from '@topos/core/extension';

import { parseTeamConfig } from '../parse.js';
import { serializeTeamConfig } from '../serialize.js';
import { TeamError, type TeamConfig, type TeamName, type TeamSource } from '../types.js';

/** 团队配置的固定文件名（design 的 AGENT_HOME 布局：`teams/<name>/TEAM.md`）。 */
export const TEAM_FILE_NAME = 'TEAM.md';

export interface NodeTeamSourceOptions {
  /** 团队根目录，通常是 `teamsDirOf(workspace.scope.paths)`。 */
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
    async load(name: TeamName): Promise<TeamConfig | null> {
      if (!isSafePathSegment(name)) {
        return null;
      }
      let text: string;
      try {
        text = await readFile(path.join(options.dir, name, TEAM_FILE_NAME), 'utf8');
      } catch {
        // 「没有这个团队」在调用方那一侧的处置是：报「没有这个团队」并列出可选项。
        return null;
      }
      /*
       * **解析失败抛，不当成"没有这个团队"。** 两者的下一步完全不同：前者要用户去
       * 修那份文件（错误信息里写着哪一行不认识），后者要他去挑一个别的团队。
       * 揉成 `null` 的现象是「我明明写了这个团队，它说没有」。
       */
      return parseTeamConfig(text, name);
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
     * 落一份团队配置。**序列化收在这里**——「这份文本长什么样」只该有一个答案，
     * 而 `serializeTeamConfig` 就是那个答案；让调用方各自序列化一遍就是第二个写法。
     *
     * 非法名字**抛错**，与 `load` 的返回 `null` 相反：那两处的正确兜底方向本来就不同。
     * "这个团队不存在"是一种正常答案；"我把你要的名字改了改然后写了"不是。
     *
     * 写入走与 `DocStore` 同一份原子替换：截断式覆写在进程被杀时会留下半截文件，
     * 而一份半截的 `TEAM.md` 意味着团长与成员的界线当场消失。
     */
    async save(name: TeamName, config: TeamConfig): Promise<void> {
      if (!isSafePathSegment(name)) {
        throw new TeamError(
          'team-invalid',
          `团队名 ${JSON.stringify(name)} 不合法：不得含路径分隔符或首尾空白——` +
            `一个没被拦住的 ../ 在写这一侧是覆盖任意文件，不只是读到它`,
        );
      }
      await writeFileAtomic(
        path.join(options.dir, name, TEAM_FILE_NAME),
        serializeTeamConfig(config),
      );
    },
  });
}

/** 团队目录在工作区数据目录下的名字（物理位置 `<ws>/teams/`，与迁出 core 之前逐字节相同）。 */
export const TEAMS_DATA_DIR = 'teams';

/**
 * 工作区里团队配置的根目录。**由本插件自己算**（`WorkspacePaths.dataDir`，design §23 / U3）：
 * core 的工作区布局不再认识团队，旧字段 `WorkspacePaths.teams` 已删除。
 */
export function teamsDirOf(paths: { dataDir(name: string): string }): string {
  return paths.dataDir(TEAMS_DATA_DIR);
}
