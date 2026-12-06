/**
 * 技能来源的分层：**同名时谁生效只在这里定义一次**，模型（`Skill` 工具、名称索引、`/`
 * 补全）与界面（技能页、管理列表）都按这一份排序。
 *
 * 从高到低：
 *
 *  1. 工作区技能目录（本插件管理，`<工作区数据目录>/skills`）
 *  2. 工作区外部技能 `<工作区文件夹>/.agents/skills`（只读）
 *  3. 用户技能目录（本插件管理，安装的落点）
 *  4. 用户外部技能 `~/.claude/skills`（只读，Agent Skills 生态的全局落点）
 *  5. 内置
 *
 * 两条规则叠出来：越靠近具体场景的越说了算（工作区 > 用户 > 内置，与原来的三层一致）；
 * 同一范围里本插件管理的目录压过外部目录——用户在本产品里装或改过的那一份，不该被别的
 * 工具里的同名技能悄悄顶掉。
 *
 * **外部两层只读**：本插件不在那里写入、删除或改名；删除入口只认本插件管理的两层
 * （`management-control.ts` 的 `removableLayers`）。`~` 取进程上下文的 `homedir`，不取进程
 * 环境，宿主与测试都能给定它。
 */
import path from 'node:path';

import type { ProcessContext, WorkspaceContext } from '@topos/core';

import { createPresetSkills } from './assets.js';
import type { SkillSource } from './ports.js';
import { createNodeSkillSource, USER_SKILLS_DIRNAME } from './source.js';
import { createUserSkills } from './user-skills.js';

export type SkillLayerOrigin = 'builtin' | 'user' | 'workspace';

export interface SkillLayer {
  readonly origin: SkillLayerOrigin;
  /** 本插件管理（可写、可删）；外部目录与内置为假。 */
  readonly managed: boolean;
  readonly source: SkillSource;
}

export function externalUserSkillsDir(homedir: string): string {
  return path.join(homedir, '.claude', USER_SKILLS_DIRNAME);
}

export function externalWorkspaceSkillsDir(workspaceRoot: string): string {
  return path.join(workspaceRoot, '.agents', USER_SKILLS_DIRNAME);
}

/** 只读外部来源：用户常用链接挂技能，所以列举时认指向目录的链接。 */
function externalSource(dir: string): SkillSource {
  return createNodeSkillSource({ dir, followLinks: true });
}

/** 用户范围的层，由高到低：用户技能目录、`~/.claude/skills`、内置。 */
export function userSkillLayers(
  process: Pick<ProcessContext, 'home' | 'layout' | 'homedir'>,
  userId: string | undefined,
): readonly SkillLayer[] {
  return [
    { origin: 'user', managed: true, source: createUserSkills(process, userId) },
    {
      origin: 'user',
      managed: false,
      source: externalSource(externalUserSkillsDir(process.homedir)),
    },
    { origin: 'builtin', managed: false, source: createPresetSkills() },
  ];
}

/** 工作区范围的层，由高到低：工作区两层在前，其后是用户范围的三层。 */
export function workspaceSkillLayers(workspace: WorkspaceContext): readonly SkillLayer[] {
  return [
    {
      origin: 'workspace',
      managed: true,
      source: createNodeSkillSource({ dir: path.join(workspace.scope.dir, USER_SKILLS_DIRNAME) }),
    },
    {
      origin: 'workspace',
      managed: false,
      source: externalSource(externalWorkspaceSkillsDir(workspace.scope.root)),
    },
    ...userSkillLayers(workspace.process, workspace.userId),
  ];
}

/** 名字在哪一层生效（由高到低第一个有正文的）；都没有为 `undefined`。 */
export async function effectiveLayerOf(
  layers: readonly SkillLayer[],
  name: string,
): Promise<SkillLayer | undefined> {
  for (const layer of layers) {
    if ((await layer.source.dirOf?.(name)) != null) {
      return layer;
    }
  }
  return undefined;
}
