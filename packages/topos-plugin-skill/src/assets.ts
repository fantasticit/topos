/**
 * 包自带的技能与用户级的技能目录。
 *
 * 与 core 的 `composition/assets.ts` 同一条理由（design §9 末段）：不自带，每个宿主
 * 都得从零攒一套，而更常见的结局是**根本没人攒**——机制齐备，一个可用的资产都没有，
 * 模型面对的是一份空清单，于是它只会说"我做不到"。
 *
 * ## 统一的预制技能入口
 *
 * `assets/skills/` 跟着 `createBuiltinSkills()` 一起从 `@topos/core` 搬到这里，
 * 运行时内置技能仍由本包加载；第三方素材独立放在 `@topos/skills`。
 * `createPresetSkills()` 组合两者，模型与界面共用这个入口，避免目录漂移。
 *
 * ## 只读
 *
 * 这里没有任何写盘路径。内置资产随包发布、随包升级；用户要改，改的是自己工作区里
 * 的同名文件。把内置的 seed 到工作区去看着更"透明"，代价是升级时必须回答
 * "用户改过的那份要不要覆盖"——那个问题没有好答案。
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { USER_SKILLS_DIRNAME } from '@topos/core/protocol';
import { overlaySource } from '@topos/core';

import { createNodeSkillSource } from './source.js';
import type { SkillSource } from './ports.js';

/**
 * 包自带资产的根目录。
 *
 * 从本模块位置回推包根：`src/` 与 `dist/` 到包根都是一级，源码跑测试与产物跑生产
 * 因此指向同一个 `assets/`。目录随包发布（`package.json` 的 `files` 含它）——
 * **不进 files 就等于装了包却一个资产都没有**，而那不会报错，只会让清单是空的。
 */
export const BUILTIN_ASSETS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'assets',
);

export const BUILTIN_SKILLS_DIR = path.join(BUILTIN_ASSETS_DIR, 'skills');

export function createBuiltinSkills(): SkillSource {
  return createNodeSkillSource({ dir: BUILTIN_SKILLS_DIR });
}

/** 第三方素材单独分发，不混入运行时内置资产及其领域无关审计。 */
export function createPresetSkills(): SkillSource {
  const root = path.dirname(createRequire(import.meta.url).resolve('@topos/skills/package.json'));
  return overlaySource(
    createBuiltinSkills(),
    createNodeSkillSource({ dir: path.join(root, 'assets', 'skills') }),
  );
}

/**
 * 用户级技能目录：`<home>/skills`。
 *
 * **装一个新技能就落在这里**。它是"这个人有哪些技能"，跟着人走，不跟着某一个工作区走：
 * 装在工作区里的话，换个工作区就得再装一遍，而用户并不认为自己换了个人。
 *
 * 不带 `users/<uid>/` 那一层——这与用户的表述一致（"安装在 `.topos` 文件夹内"），
 * 且默认就是单用户。
 *
 * 目录名走**协议层**那份常量（`USER_SKILLS_DIRNAME`）：宿主要往同一个地方装东西，
 * 两处各抄一份字面量的后果**不报错**——装完了模型看不见。
 */
export function createUserSkills(home: string): SkillSource {
  return createNodeSkillSource({ dir: path.join(home, USER_SKILLS_DIRNAME) });
}
