import path from 'node:path';

import type { PluginWorkspaceReader } from '@topos/plugin-node-api';

import { createPresetSkills } from './assets.js';
import { externalUserSkillsDir, externalWorkspaceSkillsDir } from './skill-layers.js';
import { createNodeSkillSource, USER_SKILLS_DIRNAME } from './source.js';
import { createUserSkills, type UserSkillsOwner } from './user-skills.js';

/** 内置层是否带这个名字。 */
export async function presetLayerOf(name: string): Promise<'builtin' | null> {
  return (await createPresetSkills().dirOf?.(name)) == null ? null : 'builtin';
}

/** 只读外部目录 `dir` 里是否有这个名字（认链接，与 `skill-layers.ts` 同一判据）。 */
async function externalHas(dir: string, name: string): Promise<boolean> {
  return (await createNodeSkillSource({ dir, followLinks: true }).dirOf?.(name)) != null;
}

/**
 * 用户层的同名技能删掉之后顶上来的：只读的 `~/.claude/skills`（算用户层），其次内置。
 * 不知道用户主目录时只看内置。
 */
export async function belowUserLayerOf(
  owner: UserSkillsOwner,
  name: string,
): Promise<'user' | 'builtin' | null> {
  if (
    owner.homedir !== undefined &&
    (await externalHas(externalUserSkillsDir(owner.homedir), name))
  ) {
    return 'user';
  }
  return presetLayerOf(name);
}

/**
 * 删除之后，**工作区层之下**还有哪一层的同名技能会顶上来：用户层，其次内置层。
 *
 * 这是控制面返回的 `remaining` 与 `fallback` 的唯一来源，语义是「当前工作区可见层」。
 * 它回答的是「这个名字对眼前这个工作区还剩什么」，**不**用来决定要不要清停用记录——
 * 那要看全局（见 `skillSurvivesRemoval`）。
 */
export async function lowerLayerOf(
  owner: UserSkillsOwner,
  name: string,
): Promise<'user' | 'builtin' | null> {
  if ((await createUserSkills(owner, owner.userId).dirOf?.(name)) != null) {
    return 'user';
  }
  return belowUserLayerOf(owner, name);
}

/**
 * 删除之后这个名字是否仍有人在用。控制面与命令行共用这唯一一处判据，决定要不要清停用记录。
 *
 * 停用记录按用户存、不按工作区存，所以要问**所有**可能残留的层：下层（用户、内置）加上平台
 * `list()` 给出的每个可见工作区的工作区层。隐藏工作区不在 `list()` 里，不算残留。
 * 端口读不到工作区清单时无法证明没有残留，保守地保留记录。
 */
export async function skillSurvivesRemoval(
  owner: UserSkillsOwner,
  workspaces: PluginWorkspaceReader | undefined,
  name: string,
): Promise<boolean> {
  if ((await lowerLayerOf(owner, name)) !== null) {
    return true;
  }
  const list = workspaces?.list;
  const contextOf = workspaces?.contextOf;
  if (list === undefined || contextOf === undefined) {
    return true;
  }
  for (const { id } of await list.call(workspaces)) {
    const { scope } = await contextOf.call(workspaces, id);
    const root = path.join(scope.dir, USER_SKILLS_DIRNAME);
    if ((await createNodeSkillSource({ dir: root }).dirOf?.(name)) != null) {
      return true;
    }
    if (await externalHas(externalWorkspaceSkillsDir(scope.root), name)) {
      return true;
    }
  }
  return false;
}
