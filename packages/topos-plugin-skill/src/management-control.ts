import { rm } from 'node:fs/promises';
import path from 'node:path';

import { assertSafePathSegment, describeAsset, type WorkspaceContext } from '@topos/core';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { createUserSkills } from './assets.js';
import { readSkillAvatar, skillDisplayOf, skillDisplaySource } from './display.js';
import { dormantExpertSkills } from './expert-packages.js';
import { workspaceSkillSource } from './runtime.js';
import { createNodeSkillSource, USER_SKILLS_DIRNAME } from './source.js';

export const SKILL_MANAGEMENT_METHODS = [
  'skill.list',
  'skill.avatar',
  'skill.read',
  'skill.write',
  'skill.remove',
  'skill.dormant',
] as const;

async function workspaceOf(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<WorkspaceContext> {
  const contextOf = context.workspace?.contextOf;
  if (contextOf === undefined) {
    throw new ControlError(
      'SKILL_WORKSPACE_UNAVAILABLE',
      '当前宿主未提供工作区访问能力，无法管理技能。',
    );
  }
  return contextOf(requiredString(params, 'workspaceId'));
}

function removableLayers(context: PluginControlContext, workspace: WorkspaceContext) {
  const userRoot = path.join(context.home, USER_SKILLS_DIRNAME);
  return [
    {
      origin: 'workspace' as const,
      root: path.join(workspace.scope.dir, USER_SKILLS_DIRNAME),
      source: createNodeSkillSource({
        dir: path.join(workspace.scope.dir, USER_SKILLS_DIRNAME),
      }),
    },
    { origin: 'user' as const, root: userRoot, source: createUserSkills(context.home) },
  ];
}

async function removableLayer(
  context: PluginControlContext,
  workspace: WorkspaceContext,
  name: string,
) {
  for (const layer of removableLayers(context, workspace)) {
    if ((await layer.source.dirOf?.(name)) != null) {
      return layer;
    }
  }
  return undefined;
}

async function listSkills(context: PluginControlContext, workspace: WorkspaceContext) {
  const source = workspaceSkillSource(workspace);
  return Promise.all(
    (await source.list()).map(async (name) => {
      const body = await source.load(name).catch(() => null);
      const layer = await removableLayer(context, workspace, name);
      const shown = await skillDisplaySource(workspace, name);
      return {
        name,
        ...(body === null ? {} : { description: describeAsset(body) }),
        ...(await skillDisplayOf(shown.source, name, workspace)),
        ...(shown.preset ? { preset: true as const } : {}),
        ...(layer === undefined ? {} : { origin: layer.origin, removable: true as const }),
      };
    }),
  );
}

async function removeSkill(
  context: PluginControlContext,
  workspace: WorkspaceContext,
  requestedName: string,
) {
  const name = assertSafePathSegment(requestedName, 'skill');
  const layer = await removableLayer(context, workspace, name);
  const directory = await layer?.source.dirOf?.(name);
  if (layer === undefined || directory == null) {
    throw new ControlError(
      'ASSET_NOT_REMOVABLE',
      `无法删除技能 ${name}。它不是用户或当前工作区安装的技能，可能属于随应用提供的内置资产。请只删除自行安装或创建的技能。`,
    );
  }
  const relative = path.relative(path.resolve(layer.root), path.resolve(directory));
  if (
    relative === '' ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new ControlError('CONTRACT', '拒绝删除不在受管目录中的内容。');
  }
  await rm(path.resolve(directory), { recursive: true });
  return { name, origin: layer.origin, removed: true as const };
}

export async function handleSkillManagement(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === 'skill.dormant') {
    const packages = context.expertPackages;
    if (packages === undefined) {
      throw new ControlError(
        'SKILL_EXPERT_PACKAGES_UNAVAILABLE',
        '当前宿主未提供专家包目录，无法列出随专家提供的技能。',
      );
    }
    return dormantExpertSkills(await packages.list());
  }
  const workspace = await workspaceOf(context, params);
  if (method === 'skill.list') {
    return listSkills(context, workspace);
  }
  const name = requiredString(params, 'name');
  if (method === 'skill.avatar') {
    return readSkillAvatar(
      (await skillDisplaySource(workspace, name)).source,
      name,
      requiredString(params, 'path'),
      workspace,
    );
  }
  if (method === 'skill.remove') {
    return removeSkill(context, workspace, name);
  }
  if (method === 'skill.read') {
    const body = await workspaceSkillSource(workspace).load(name);
    if (body === null) {
      throw new ControlError(
        'ASSET_MISSING',
        `找不到名为 ${name} 的技能，无法打开它的正文。它可能已被删除或改名。请返回列表刷新后重新选择。`,
      );
    }
    return { name, body };
  }
  const safe = assertSafePathSegment(name, 'skill');
  await workspace.process.docs.write(
    path.join(workspace.scope.dir, USER_SKILLS_DIRNAME, safe, 'SKILL.md'),
    requiredString(params, 'body'),
  );
  return { name };
}
