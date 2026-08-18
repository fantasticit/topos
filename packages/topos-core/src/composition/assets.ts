/**
 * 包自带的技能 / 专家 / 团队，以及"工作区盖过内置"的组合。
 *
 * 与 `prompts.ts` 同一条理由（design §9 末段）：不自带，每个宿主都得从零攒一套，
 * 而更常见的结局是**根本没人攒**——三套机制齐备，一个可用的资产都没有，模型面对的
 * 是一份空清单，于是它只会说"我做不到"。
 *
 * ## 覆盖，不是合并
 *
 * 工作区里同名的那份**整个盖掉**内置的。按字段合并会造出一份两边都没写过的配置：
 * 用户以为自己改的是全部，实际上只改了一半，另一半还随包升级悄悄变——而专家配置
 * 决定的是工具面与文件效果模式，这种"一半"的代价是一个本该只读的子代理带着写入
 * 工具跑起来。
 *
 * ## 只读
 *
 * 这里没有任何写盘路径。内置资产随包发布、随包升级；用户要改，改的是自己工作区里
 * 的同名文件。把内置的 seed 到工作区去看着更"透明"，代价是升级时必须回答
 * "用户改过的那份要不要覆盖"——那个问题没有好答案。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { USER_EXPERTS_DIRNAME, USER_SKILLS_DIRNAME } from '../protocol/paths.js';
import { createNodeExpertSource } from '../node/expert-source.js';
import { createNodeSkillSource } from '../node/skill-source.js';
import { createNodeTeamSource } from '../node/team-source.js';
import type { ExpertSource } from '../expert/types.js';
import type { TeamSource } from '../team/types.js';
import type { SkillSource } from '../tools/ports.js';

/**
 * 包自带资产的根目录。
 *
 * 从本模块位置回推包根：`src/composition/` 与 `dist/composition/` 到包根都是两级，
 * 源码跑测试与产物跑生产因此指向同一个 `assets/`。目录随包发布（`package.json`
 * 的 `files` 含它）——**不进 files 就等于装了包却一个资产都没有**，而那不会报错，
 * 只会让清单是空的。
 */
export const BUILTIN_ASSETS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'assets',
);

export const BUILTIN_SKILLS_DIR = path.join(BUILTIN_ASSETS_DIR, 'skills');
export const BUILTIN_EXPERTS_DIR = path.join(BUILTIN_ASSETS_DIR, 'experts');
export const BUILTIN_TEAMS_DIR = path.join(BUILTIN_ASSETS_DIR, 'teams');

export function createBuiltinSkills(): SkillSource {
  return createNodeSkillSource({ dir: BUILTIN_SKILLS_DIR });
}

export function createBuiltinExperts(): ExpertSource {
  return createNodeExpertSource({ dir: BUILTIN_EXPERTS_DIR });
}

export function createBuiltinTeams(): TeamSource {
  return createNodeTeamSource({ dir: BUILTIN_TEAMS_DIR });
}

/**
 * 用户级资产目录：`<home>/skills`、`<home>/experts`。
 *
 * **装一个新技能就落在这里**。它是"这个人有哪些技能"，跟着人走，不跟着某一个工作区走：
 * 装在工作区里的话，换个工作区就得再装一遍，而用户并不认为自己换了个人。
 *
 * 不带 `users/<uid>/` 那一层——这与用户的表述一致（"安装在 `.topos` 文件夹内"），
 * 且默认就是单用户。真要按用户分，那是另一次改动，不该现在预留一个空目录。
 */
export function createUserSkills(home: string): SkillSource {
  // 目录名走协议层那份常量：宿主要往同一个地方装东西，两处各抄一份字面量的
  // 后果**不报错**——装完了模型看不见。那两个常量的注释说的正是这件事。
  return createNodeSkillSource({ dir: path.join(home, USER_SKILLS_DIRNAME) });
}

export function createUserExperts(home: string): ExpertSource {
  return createNodeExpertSource({ dir: path.join(home, USER_EXPERTS_DIRNAME) });
}

/** 三个来源端口共有的形状。泛型而不是各写一遍——三份"一模一样"的实现迟早漂移。 */
interface NamedSource {
  load(name: string): Promise<string | null>;
  list(): Promise<readonly string[]>;
  /** 只有技能来源有；见 `SkillSource.dirOf`。 */
  dirOf?(name: string): Promise<string | null>;
}

/**
 * `primary` 盖过 `fallback`。
 *
 * `load` 只在 primary 返回 `null` 时才落到 fallback——**`null` 是"没有这个名字"这个
 * 正常状态**，不是错误（见各 source 的实现注释）。
 *
 * `list` 是并集去重，且**primary 的名字排在前面**：那是呈现给模型的顺序，用户自己
 * 放进工作区的东西应当先被看到。
 */
export function overlaySource<T extends NamedSource>(primary: T, fallback: T): T {
  return Object.freeze({
    ...primary,
    async load(name: string): Promise<string | null> {
      return (await primary.load(name)) ?? (await fallback.load(name));
    },
    /*
     * 目录必须跟着**正文的胜者**走。
     *
     * 用户自己那份盖过内置那份时，目录若还指着内置目录，模型会照着 A 的正文去跑 B 的
     * 脚本——两份同名技能的脚本参数并不保证一样，而这种错跑不会报"找不到"，
     * 它会安静地做错事。
     */
    async dirOf(name: string): Promise<string | null> {
      const own = (await primary.dirOf?.(name)) ?? null;
      if (own !== null) {
        return own;
      }
      // primary 有正文却给不出目录（内存来源）时**到此为止**：再往下问就会把
      // primary 的正文配上 fallback 的脚本目录。
      return (await primary.load(name)) === null ? ((await fallback.dirOf?.(name)) ?? null) : null;
    },
    async list(): Promise<readonly string[]> {
      const [own, builtin] = await Promise.all([primary.list(), fallback.list()]);
      return Object.freeze([...new Set([...own, ...builtin])]);
    },
  }) as T;
}
