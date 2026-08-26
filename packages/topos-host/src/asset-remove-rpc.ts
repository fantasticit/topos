import { rm } from 'node:fs/promises';
import path from 'node:path';

import { assertSafePathSegment, USER_SKILLS_DIRNAME, type WorkspaceContext } from '@topos/core';
import { createNodeSkillSource, createUserSkills, type SkillSource } from '@topos/plugin-skill';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';

export type RemovableAssetOrigin = 'user' | 'workspace';

export interface RemovedSkill {
  readonly name: string;
  readonly origin: RemovableAssetOrigin;
  readonly removed: true;
}

interface RemovableSkillLayer {
  readonly origin: RemovableAssetOrigin;
  readonly root: string;
  readonly source: SkillSource;
}

/** 递归删除只能落在已知受管根目录内，避免路径输入扩大删除范围。 */
export async function removeManagedDirectory(root: string, child: string): Promise<void> {
  if (!isManagedDirectory(root, child)) {
    throw new HostError('CONTRACT', '拒绝删除不在受管目录中的内容。');
  }
  await rm(path.resolve(child), { recursive: true });
}

export function isManagedDirectory(root: string, child: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(child));
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

export async function removeSkill(
  host: ToposHost,
  workspace: WorkspaceContext,
  requestedName: string,
): Promise<RemovedSkill> {
  const name = assertSafePathSegment(requestedName, 'skill');
  const layer = await removableSkillLayerOf(host, workspace, name);
  if (layer !== undefined) {
    const directory = await layer.source.dirOf?.(name);
    if (directory === null || directory === undefined) {
      throw new HostError('CONTRACT', `技能 ${name} 的来源在删除前发生了变化。`);
    }
    await removeManagedDirectory(layer.root, directory);
    return { name, origin: layer.origin, removed: true };
  }

  throw new HostError(
    'ASSET_NOT_REMOVABLE',
    `无法删除技能 ${name}。它不是用户或当前工作区安装的技能，可能属于随应用提供的内置资产。请只删除自行安装或创建的技能。`,
  );
}

export async function removableSkillOriginOf(
  host: ToposHost,
  workspace: WorkspaceContext,
  requestedName: string,
): Promise<RemovableAssetOrigin | undefined> {
  const name = assertSafePathSegment(requestedName, 'skill');
  return (await removableSkillLayerOf(host, workspace, name))?.origin;
}

function removableSkillLayersOf(
  host: ToposHost,
  workspace: WorkspaceContext,
): readonly RemovableSkillLayer[] {
  const userRoot = path.join(host.process.home, USER_SKILLS_DIRNAME);
  return [
    {
      origin: 'workspace' as const,
      root: workspace.scope.paths.skills,
      source: createNodeSkillSource({ dir: workspace.scope.paths.skills }),
    },
    {
      origin: 'user' as const,
      root: userRoot,
      source: createUserSkills(host.process.home),
    },
  ];
}

async function removableSkillLayerOf(
  host: ToposHost,
  workspace: WorkspaceContext,
  name: string,
): Promise<RemovableSkillLayer | undefined> {
  for (const layer of removableSkillLayersOf(host, workspace)) {
    const directory = await layer.source.dirOf?.(name);
    if (directory !== null && directory !== undefined) {
      return layer;
    }
  }
  return undefined;
}
