import { readdir } from 'node:fs/promises';
import path from 'node:path';

import type { WorkspaceContext } from '@topos/core';

import { createPresetSkills, createUserSkills } from './assets.js';
import { createNodeSkillSource, USER_SKILLS_DIRNAME } from './source.js';

/**
 * 停用记录按用户存、不按工作区存，所以「删完之后这个名字还有没有人在用」要问**所有**可能
 * 残留的层：该用户名下每个工作区的工作区层、用户层、内置层。只看当前工作区会把别的
 * 工作区里同名技能的停用记录误清。
 */
async function siblingWorkspaceSkillRoots(workspace: WorkspaceContext): Promise<string[]> {
  const parent = path.dirname(workspace.scope.dir);
  const entries = await readdir(parent, { withFileTypes: true }).catch(() => []);
  const roots = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(parent, entry.name, USER_SKILLS_DIRNAME));
  return [...new Set([path.join(workspace.scope.dir, USER_SKILLS_DIRNAME), ...roots])];
}

/** 删除之后是否仍有任何一层带这个名字。控制面与命令行共用这唯一一处判据。 */
export async function skillSurvivesRemoval(
  home: string,
  workspace: WorkspaceContext,
  name: string,
): Promise<boolean> {
  if ((await createUserSkills(home).dirOf?.(name)) != null) {
    return true;
  }
  if ((await createPresetSkills().dirOf?.(name)) != null) {
    return true;
  }
  for (const root of await siblingWorkspaceSkillRoots(workspace)) {
    if ((await createNodeSkillSource({ dir: root }).dirOf?.(name)) != null) {
      return true;
    }
  }
  return false;
}
