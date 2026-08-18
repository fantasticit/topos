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

import { SKILL_FILE_NAME } from '../protocol/paths.js';
import { isSafePathSegment } from '../scope/paths.js';
import type { SkillSource } from '../tools/ports.js';

/**
 * 技能正文的固定文件名。**定义在协议层**（`protocol/paths.ts`）：界面也要拿它，
 * 而界面只引得到 `@topos/core/protocol`。这里转出一次，本模块的既有引用不必改。
 */
export { SKILL_FILE_NAME } from '../protocol/paths.js';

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

export function createNodeSkillSource(options: NodeSkillSourceOptions): SkillSource {
  const fileName = options.fileName ?? SKILL_FILE_NAME;

  return Object.freeze({
    async load(name: string): Promise<string | null> {
      if (!isSafePathSegment(name)) {
        return null;
      }
      try {
        return await readFile(path.join(options.dir, name, fileName), 'utf8');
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
      return (await isFile(path.join(dir, fileName))) ? dir : null;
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
          (await isFile(path.join(options.dir, entry.name, fileName)))
            ? [entry.name]
            : [],
        ),
      );
      return names.flat().sort();
    },
  });
}
