/**
 * `SkillSource` 的 Node 实现：技能正文来自 `<workspace>/skills/<name>/SKILL.md`。
 *
 * 与本层其余适配器同规矩——只做最薄的转接。两处例外必须说明，因为它们看起来像判定：
 *
 *  1. **技能名要过安全片段校验。** 一个没被拦住的 `../../` 会让「按名取技能」
 *     变成「按路径读任意文件」。校验直接复用 `src/scope/paths.ts` 那一份实现，
 *     不在这里另写——两套路径判定必然漂移。
 *  2. **目录不存在返回空表，而不是抛错。** 这与提示词端口刻意相反：提示词读不到
 *     是安全约束节整节消失（fail-open，必须抛），而「这个工作区还没有技能」是
 *     **正常状态**，抛错只会让一个新建的工作区连一次任务都跑不起来。
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { SKILL_FILE_NAME } from '@topos/core/protocol';
import { isSafePathSegment } from '@topos/core';
import type { SkillSource } from './ports.js';

/**
 * 技能正文的固定文件名。**定义在协议层**（`protocol/paths.ts`）：界面也要拿它，
 * 而界面只引得到 `@topos/core/protocol`。这里转出一次，本模块的既有引用不必改。
 */
export { SKILL_FILE_NAME } from '@topos/core/protocol';

export interface NodeSkillSourceOptions {
  /** 技能根目录，通常是 `WorkspacePaths.skills`。 */
  readonly dir: string;
  /** 正文文件名，缺省 `SKILL.md`。 */
  readonly fileName?: string | undefined;
}

async function isFile(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isFile();
  } catch {
    return false;
  }
}

/**
 * 找出这个目录里的技能正文，**大小写都认**（`SKILL.md` / `skill.md`）。找不到返回 `null`。
 *
 * 为什么要认两种：Agent Skills 生态里两种拼法都在流传，而用户从压缩包装进来的那份
 * 是什么拼法由包作者决定。只认一种的后果在 macOS / Windows 上看不出来（文件系统本身
 * 不分大小写），一到 Linux 就变成"装是装上了，`Skill` 说没有这个技能"——**同一份包
 * 在两台机器上行为不同**，而这类问题最难查。
 *
 * **一律走 readdir，不先 `stat` 一把精确名。** 那个"快路径"看着无害，实际会让本函数
 * 的行为跟着文件系统区不区分大小写走：在 macOS 上 `stat` 直接命中，返回的是**调用方
 * 拼出来的**名字；在 Linux 上才轮到扫描，返回的是**盘上真实的**名字。两台机器上返回
 * 值不同，而这条差异在 macOS 上写不出能变红的用例——变异检验当场证实了这一点：
 * 去掉扫描分支，本机零条用例变红。
 *
 * 精确名优先于大小写匹配：大小写敏感的卷上两份可以同时存在，取哪一份不能由
 * `readdir` 的顺序决定。
 */
export async function findSkillFile(dir: string, fileName: string): Promise<string | null> {
  const names = (await readdir(dir, { withFileTypes: true }).catch(() => [])).map(
    (entry) => entry.name,
  );
  const wanted = fileName.toLowerCase();
  const hit = names.includes(fileName)
    ? fileName
    : names.find((name) => name.toLowerCase() === wanted);
  if (hit === undefined) {
    return null;
  }
  const target = path.join(dir, hit);
  return (await isFile(target)) ? target : null;
}

export function createNodeSkillSource(options: NodeSkillSourceOptions): SkillSource {
  const fileName = options.fileName ?? SKILL_FILE_NAME;

  return Object.freeze({
    async load(name: string): Promise<string | null> {
      if (!isSafePathSegment(name)) {
        return null;
      }
      try {
        const body = await findSkillFile(path.join(options.dir, name), fileName);
        return body === null ? null : await readFile(body, 'utf8');
      } catch {
        // 「没有这个技能」与「这份技能读不出来」在模型那一侧的处置是同一个：换一个名字。
        // 区分二者需要一条它无从利用的信息，代价是每个调用方都得处理一种新的失败形态。
        return null;
      }
    },

    /**
     * 技能目录的绝对路径。**判据是那份正文在不在**，与 `load` 同一条：
     * 目录存在但没有 `SKILL.md` 的，`load` 会返回 `null`，这里也必须返回 `null`，
     * 否则模型会拿到一个"有目录、没正文"的东西，并据此拼出跑不通的命令。
     */
    async dirOf(name: string): Promise<string | null> {
      if (!isSafePathSegment(name)) {
        return null;
      }
      const dir = path.resolve(options.dir, name);
      return (await findSkillFile(dir, fileName)) === null ? null : dir;
    },

    async list(): Promise<readonly string[]> {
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
          (await findSkillFile(path.join(options.dir, entry.name), fileName)) !== null
            ? [entry.name]
            : [],
        ),
      );
      return names.flat().sort();
    },
  });
}
