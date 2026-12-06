/**
 * 用户级技能目录：`<dataDir>/skills`，即 `<home>/users/<uid>/skills`。
 *
 * **装一个新技能就落在这里**，跟着人走、不跟着某一个工作区走。落点只经平台布局的 `dataDir`
 * 取得，本插件不再自己决定它在家目录的哪里。
 *
 * ## 从 `<home>/skills` 搬家
 *
 * 上一代把它放在家目录根下的 `skills/`（不分用户）。首次访问时把旧目录里的技能逐个搬进来：
 * 新的优先、绝不覆盖；搬不动的留在原处、不丢数据、下次访问重试；全部处理完才留标记
 * （判据与用例见 `user-skills-legacy-migration.ts`，入口是 `migrate.ts`）。旧目录是不分用户的，所以**第一个访问它的用户**拿走这些技能；
 * 缺省的单用户配置下就是那一个用户。
 */
import { createAgentHomeLayout, type AgentHomeLayout } from '@topos/core';

import { legacyUserSkillsDirOf, migrateLegacyUserSkills } from './migrate.js';
import type { SkillSource } from './ports.js';
import { createNodeSkillSource, USER_SKILLS_DIRNAME } from './source.js';

/** 调用方没带用户标识时沿用的缺省用户（两个组合根共同的缺省用户约定）。 */
export const FALLBACK_USER_ID = 'local';

/** 取用户级技能目录所需的最小上下文：布局给了就用，没给由 home 推出。 */
export interface UserSkillsHome {
  readonly home: string;
  readonly layout?: AgentHomeLayout | undefined;
}

/** 某个用户的用户级技能：目录上下文加上用户标识。 */
export interface UserSkillsOwner extends UserSkillsHome {
  readonly userId: string | undefined;
  /** 用户主目录（`~`）；给了才把只读的 `~/.claude/skills` 算作这个用户的一层（见 `skill-layers.ts`）。 */
  readonly homedir?: string | undefined;
}

export interface UserSkillsLocation {
  readonly dir: string;
  /** 上一代的落点。只在搬家里被读。 */
  readonly legacyDir: string;
}

export function userSkillsLocation(
  source: UserSkillsHome,
  userId: string | undefined,
): UserSkillsLocation {
  const layout = source.layout ?? createAgentHomeLayout(source.home);
  return {
    dir: layout.user(userId ?? FALLBACK_USER_ID).dataDir(USER_SKILLS_DIRNAME),
    legacyDir: legacyUserSkillsDirOf(layout.root),
  };
}

/** 保证旧目录已搬进新落点（幂等；失败下次再试）。 */
export function settleUserSkills(location: UserSkillsLocation): void {
  migrateLegacyUserSkills({ legacyDir: location.legacyDir, targetDir: location.dir });
}

/** 用户级技能目录，且保证搬家已经跑过。写入类入口（安装）用它。 */
export function userSkillsDirOf(source: UserSkillsHome, userId: string | undefined): string {
  const location = userSkillsLocation(source, userId);
  settleUserSkills(location);
  return location.dir;
}

/** 用户级技能来源：每次访问前先保证搬家已完成。 */
export function createUserSkills(source: UserSkillsHome, userId: string | undefined): SkillSource {
  const location = userSkillsLocation(source, userId);
  const inner = createNodeSkillSource({ dir: location.dir });
  const settled = <T>(run: () => Promise<T>): Promise<T> => {
    settleUserSkills(location);
    return run();
  };
  return Object.freeze({
    load: (name: string) => settled(() => inner.load(name)),
    list: () => settled(() => inner.list()),
    dirOf: (name: string) => settled(async () => (await inner.dirOf?.(name)) ?? null),
  });
}
