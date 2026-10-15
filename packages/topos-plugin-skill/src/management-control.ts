import { rm } from 'node:fs/promises';
import path from 'node:path';

import { assertSafePathSegment, describeAsset, type WorkspaceContext } from '@topos/core';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { createPresetSkills, createUserSkills } from './assets.js';
import { readSkillAvatar, skillDisplayOf, skillDisplaySource } from './display.js';
import { dormantExpertSkills } from './expert-packages.js';
import { workspaceSkillSource } from './runtime.js';
import { createNodeSkillSource, USER_SKILLS_DIRNAME } from './source.js';
import { forgetDisabledSkill, readSkillState, setSkillEnabled } from './state.js';

export const SKILL_MANAGEMENT_METHODS = [
  'skill.list',
  'skill.avatar',
  'skill.read',
  'skill.write',
  'skill.remove',
  'skill.dormant',
  'skill.set-enabled',
  'skill.state',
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
  const { disabled } = await readSkillState(workspace.process.docs, workspace.userId);
  return Promise.all(
    (await source.list()).map(async (name) => {
      const body = await source.load(name).catch(() => null);
      const layer = await removableLayer(context, workspace, name);
      const shown = await skillDisplaySource(workspace, name);
      return {
        name,
        enabled: !disabled.has(name),
        ...(body === null ? {} : { description: describeAsset(body) }),
        ...(await skillDisplayOf(shown.source, name, workspace)),
        ...(shown.preset ? { preset: true as const } : {}),
        ...(layer === undefined ? {} : { origin: layer.origin, removable: true as const }),
        ...(await fallbackOf(context, layer?.origin, name)),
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
  const remaining = await remainingLayer(context, name);
  if (remaining === null) {
    await forgetDisabledSkill(workspace.process.docs, workspace.userId, name);
  }
  return { name, origin: layer.origin, removed: true as const, remaining };
}

/** 可删除的行：删掉它之后哪一层的同名版本会顶上来。不可删除的行没有这个问题。 */
async function fallbackOf(
  context: PluginControlContext,
  origin: 'workspace' | 'user' | undefined,
  name: string,
): Promise<{ readonly fallback?: 'builtin' | 'user' }> {
  if (origin === undefined) {
    return {};
  }
  const layer =
    origin === 'workspace' ? await remainingLayer(context, name) : await presetLayer(name);
  return layer === null ? {} : { fallback: layer };
}

async function presetLayer(name: string): Promise<'builtin' | null> {
  return (await createPresetSkills().dirOf?.(name)) == null ? null : 'builtin';
}

/** 删除之后还有哪一层的同名技能会重新生效。工作区层已在 `removableLayer` 里按序处理过。 */
async function remainingLayer(
  context: PluginControlContext,
  name: string,
): Promise<'builtin' | 'user' | null> {
  if ((await createUserSkills(context.home).dirOf?.(name)) != null) {
    return 'user';
  }
  return presetLayer(name);
}

async function setEnabled(
  workspace: WorkspaceContext,
  name: string,
  params: Record<string, unknown>,
) {
  const enabled = params.enabled;
  if (typeof enabled !== 'boolean') {
    throw new ControlError('INVALID_PARAMS', 'enabled 必须是布尔值。', { rpcCode: -32602 });
  }
  if (!enabled && !(await workspaceSkillSource(workspace).list()).includes(name)) {
    throw new ControlError(
      'ASSET_MISSING',
      `找不到名为 ${name} 的技能，无法停用。它可能已被删除或改名。请返回列表刷新后重新选择。`,
    );
  }
  await setSkillEnabled(workspace.process.docs, workspace.userId, name, enabled);
  return { name, enabled };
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
  if (method === 'skill.state') {
    const state = await readSkillState(workspace.process.docs, workspace.userId);
    return {
      disabled: [...state.disabled].sort(),
      ...(state.error ? { error: true as const } : {}),
    };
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
  if (method === 'skill.set-enabled') {
    return setEnabled(workspace, assertSafePathSegment(name, 'skill'), params);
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
