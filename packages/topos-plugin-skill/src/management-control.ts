import { rm } from 'node:fs/promises';
import path from 'node:path';

import { assertSafePathSegment, describeAsset, type WorkspaceContext } from '@topos/core';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { readSkillAvatar, skillDisplayOf, skillDisplaySource } from './display.js';
import { toneOf } from './avatar-tone.js';
import { dormantExpertSkills } from './expert-packages.js';
import { assertInsideManagedRoot } from './managed-path.js';
import { belowUserLayerOf, lowerLayerOf, skillSurvivesRemoval } from './residual.js';
import { workspaceSkillSource } from './runtime.js';
import { effectiveLayerOf, workspaceSkillLayers } from './skill-layers.js';
import { createNodeSkillSource, USER_SKILLS_DIRNAME } from './source.js';
import { createUserSkills, userSkillsLocation, type UserSkillsOwner } from './user-skills.js';
import { forgetDisabledSkill, readSkillState, setSkillEnabled } from './state.js';

export const SKILL_MANAGEMENT_METHODS = [
  'skill.list',
  'skill.composer.list',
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

/** 用户级技能的归属：取自工作区上下文（它带着本次调用的用户与进程布局）。 */
function ownerOf(workspace: WorkspaceContext): UserSkillsOwner {
  return {
    home: workspace.process.home,
    layout: workspace.process.layout,
    userId: workspace.userId,
    homedir: workspace.process.homedir,
  };
}

function removableLayers(workspace: WorkspaceContext) {
  const owner = ownerOf(workspace);
  const userRoot = userSkillsLocation(owner, owner.userId).dir;
  return [
    {
      origin: 'workspace' as const,
      root: path.join(workspace.scope.dir, USER_SKILLS_DIRNAME),
      source: createNodeSkillSource({
        dir: path.join(workspace.scope.dir, USER_SKILLS_DIRNAME),
      }),
    },
    { origin: 'user' as const, root: userRoot, source: createUserSkills(owner, owner.userId) },
  ];
}

/**
 * 生效的那一份可删时给出它所在的层。生效的是只读外部目录或内置时不可删：删掉下层本插件
 * 管理的同名副本，眼前生效的那一份并不会变。
 */
async function removableLayer(workspace: WorkspaceContext, name: string) {
  const effective = await effectiveLayerOf(workspaceSkillLayers(workspace), name);
  if (effective?.managed !== true) {
    return undefined;
  }
  return removableLayers(workspace).find((layer) => layer.origin === effective.origin);
}

/** 生效那一份的范围与可删与否；内置不带范围（界面按内置处理）。 */
async function effectiveOriginOf(workspace: WorkspaceContext, name: string) {
  const effective = await effectiveLayerOf(workspaceSkillLayers(workspace), name);
  if (effective === undefined || effective.origin === 'builtin') {
    return {};
  }
  return effective.managed
    ? { origin: effective.origin, removable: true as const }
    : { origin: effective.origin };
}

async function listSkills(workspace: WorkspaceContext) {
  const source = workspaceSkillSource(workspace);
  const { disabled } = await readSkillState(workspace.process.docs, workspace.userId);
  return Promise.all(
    (await source.list()).map(async (name) => {
      const body = await source.load(name).catch(() => null);
      const effective = await effectiveOriginOf(workspace, name);
      const shown = await skillDisplaySource(workspace, name);
      return {
        name,
        enabled: !disabled.has(name),
        ...(body === null ? {} : { description: describeAsset(body) }),
        ...(await skillDisplayOf(shown.source, name, workspace)),
        ...(shown.preset ? { preset: true as const } : {}),
        ...effective,
        ...(effective.removable === true
          ? await fallbackOf(workspace, effective.origin, name)
          : {}),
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
  const layer = await removableLayer(workspace, name);
  const directory = await layer?.source.dirOf?.(name);
  if (layer === undefined || directory == null) {
    throw new ControlError(
      'ASSET_NOT_REMOVABLE',
      `无法删除技能 ${name}。它不是用户或当前工作区安装的技能，可能属于随应用提供的内置资产。请只删除自行安装或创建的技能。`,
    );
  }
  assertInsideManagedRoot(layer.root, directory);
  await rm(path.resolve(directory), { recursive: true });
  // `remaining` 是当前工作区可见层；清不清停用记录看全局残留，两者同源于 residual.ts。
  const remaining = await lowerLayerOf(ownerOf(workspace), name);
  if (!(await skillSurvivesRemoval(ownerOf(workspace), context.workspace, name))) {
    await forgetDisabledSkill(workspace.process.docs, workspace.userId, name);
  }
  return { name, origin: layer.origin, removed: true as const, remaining };
}

/** 可删除的行：删掉它之后哪一层的同名版本会顶上来。不可删除的行没有这个问题。 */
async function fallbackOf(
  workspace: WorkspaceContext,
  origin: 'workspace' | 'user' | undefined,
  name: string,
): Promise<{ readonly fallback?: 'builtin' | 'user' }> {
  if (origin === undefined) {
    return {};
  }
  // 工作区层的行删掉后用户层、内置层依序顶上；用户层的行删掉后只读的 `~/.claude/skills`、
  // 内置层依序顶上。工作区里只读的 `.agents/skills` 顶上来时不在这两类里，不报回退来源。
  const layer =
    origin === 'workspace'
      ? await lowerLayerOf(ownerOf(workspace), name)
      : await belowUserLayerOf(ownerOf(workspace), name);
  return layer === null ? {} : { fallback: layer };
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
    return listSkills(workspace);
  }
  if (method === 'skill.composer.list') {
    const listed = await listSkills(workspace);
    return {
      items: listed
        .filter((item) => item.enabled)
        .map((item) => ({
          id: item.name,
          label: item.displayName ?? item.name,
          tone: toneOf(item.name),
          ...(item.description === undefined ? {} : { detail: item.description }),
          ...(item.avatar === undefined
            ? {}
            : {
                image: {
                  params: {
                    workspaceId: item.avatar.workspaceId,
                    name: item.avatar.name,
                    path: item.avatar.path,
                  },
                  revision: item.avatar.revision,
                },
              }),
        })),
    };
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
