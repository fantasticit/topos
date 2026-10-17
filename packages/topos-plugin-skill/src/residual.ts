import path from 'node:path';

import type { PluginWorkspaceReader } from '@topos/plugin-node-api';

import { createPresetSkills } from './assets.js';
import { createNodeSkillSource, USER_SKILLS_DIRNAME } from './source.js';
import { createUserSkills, type UserSkillsOwner } from './user-skills.js';

/** 内置层是否带这个名字。 */
export async function presetLayerOf(name: string): Promise<'builtin' | null> {
  return (await createPresetSkills().dirOf?.(name)) == null ? null : 'builtin';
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
  return presetLayerOf(name);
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
    const root = path.join((await contextOf.call(workspaces, id)).scope.dir, USER_SKILLS_DIRNAME);
    if ((await createNodeSkillSource({ dir: root }).dirOf?.(name)) != null) {
      return true;
    }
  }
  return false;
}
