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

import { isSafePathSegment } from '@topos/core';
import { skillNameOf } from './expert-package.js';
import type { SkillSource } from './ports.js';

/** 技能资产的目录与正文文件名由插件自己拥有。 */
export const SKILL_FILE_NAME = 'SKILL.md';
export const USER_SKILLS_DIRNAME = 'skills';

export interface NodeSkillSourceOptions {
  /** 技能根目录，由插件按作用域目录计算。 */
  readonly dir: string;
  /** 正文文件名，缺省 `SKILL.md`。 */
  readonly fileName?: string | undefined;
  /**
   * 列举时也认指向目录的符号链接。只给只读的外部来源用（见 `external-skills.ts`）：
   * 用户在别的工具的技能目录里常用链接挂技能；本插件自己管理、会删改的目录不认链接。
   */
  readonly followLinks?: boolean | undefined;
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

export interface DeclaredSkillSourceOptions {
  /** 包根的绝对路径。`dirs` 相对它解析。 */
  readonly root: string;
  /**
   * **声明过的**技能目录，相对包根（`skills/xlsx`）。目录的最后一段即技能名。
   *
   * 与 `createNodeSkillSource` 的差别正是这一条：那一份**扫目录**，这一份**只认
   * 声明**。实物里就有这个差别会当场撞上的形态——`third/team/product-strategy-team`
   * 磁盘上有 `skills/product-playbook/`，而它的清单里根本没有 `skills` 字段。
   * 扫目录的话，一个作者从未声明过的技能会进模型的清单，而他没有被任何人问过。
   */
  readonly dirs: readonly string[];
  /** 正文文件名，缺省 `SKILL.md`。 */
  readonly fileName?: string | undefined;
}

/**
 * **只认声明**的技能来源：一个专家包带来的那几份。
 *
 * 名字不过 `isSafePathSegment` 那道闸，因为这里的名字**不是外来输入**——它是声明里
 * 那个目录的最后一段，而那条路径在解析清单时已经逐段校验过（`expert/package.ts` 的
 * `normalizeRelativePath`）。在这里再判一次就有了两处判定，两处迟早漂移。
 *
 * **「最后一段就是技能名」这条规则也只写一份**（本包的 `skillNameOf`）：它是插件清单
 * 解析定下来的，在别处再切一次字符串就是第二个定义。两处一漂，界面上那个数字与
 * 模型手里那份清单会用两套名字，而没有一处会报错。
 */
export function createDeclaredSkillSource(options: DeclaredSkillSourceOptions): SkillSource {
  const fileName = options.fileName ?? SKILL_FILE_NAME;
  const byName = new Map(
    options.dirs.map(
      (dir) => [skillNameOf(dir), path.resolve(options.root, ...dir.split('/'))] as const,
    ),
  );

  const bodyOf = async (name: string): Promise<string | null> => {
    const dir = byName.get(name);
    return dir === undefined ? null : findSkillFile(dir, fileName);
  };

  return Object.freeze({
    async load(name: string): Promise<string | null> {
      const body = await bodyOf(name);
      return body === null ? null : readFile(body, 'utf8').catch(() => null);
    },
    async dirOf(name: string): Promise<string | null> {
      return (await bodyOf(name)) === null ? null : (byName.get(name) as string);
    },
    async list(): Promise<readonly string[]> {
      const found = await Promise.all(
        [...byName.keys()].map(async (name) => ((await bodyOf(name)) === null ? [] : [name])),
      );
      return found.flat();
    },
  });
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
          (entry.isDirectory() || (options.followLinks === true && entry.isSymbolicLink())) &&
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
