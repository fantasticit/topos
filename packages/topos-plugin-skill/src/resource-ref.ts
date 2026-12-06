import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { assertSafePathSegment } from '@topos/core';
import { asRecord, ControlError, requiredString } from '@topos/core/plugin-control';
import { createPresetSkills } from './assets.js';
import { publishedResource } from './catalog-source.js';
import { resourceFile } from './document-files.js';
import { workspaceOf, type LibraryAccess } from './library-storage.js';
import type { SkillResourceRef } from './library-types.js';
import { userSkillLayers, workspaceSkillLayers } from './skill-layers.js';
import {
  createNodeSkillSource,
  findSkillFile,
  SKILL_FILE_NAME,
  USER_SKILLS_DIRNAME,
} from './source.js';

export function resourceRef(value: unknown): SkillResourceRef {
  const row = asRecord(value, '技能资源');
  if (row.kind === 'catalog') {
    return {
      kind: 'catalog',
      sourceId: requiredString(row, 'sourceId'),
      entryId: requiredString(row, 'entryId'),
      digest: requiredString(row, 'digest'),
    };
  }
  if (row.kind !== 'local' || !['user', 'workspace', 'builtin'].includes(String(row.origin))) {
    throw new ControlError('INVALID_PARAMS', '所选技能来源无效。请从目录重新打开。');
  }
  const name = assertSafePathSegment(requiredString(row, 'name'), 'skill');
  if (row.origin === 'workspace') {
    return {
      kind: 'local',
      origin: 'workspace',
      name,
      workspaceId: assertSafePathSegment(requiredString(row, 'workspaceId'), 'workspace'),
    };
  }
  return { kind: 'local', origin: row.origin as 'user' | 'builtin', name };
}

/**
 * 用户或工作区范围里的本地技能：本插件管理的目录里有就用它（可编辑）；没有时取同一范围的
 * 只读外部目录（`skill-layers.ts`），不可编辑。次序与模型取技能的次序一致。
 */
async function localRoot(
  access: LibraryAccess,
  resource: Extract<SkillResourceRef, { kind: 'local' }>,
): Promise<{ root: string; editable: boolean }> {
  const workspace =
    resource.origin === 'workspace'
      ? await workspaceOf(access, resource.workspaceId as string)
      : undefined;
  const base =
    workspace === undefined
      ? access.runtime.layout.user(access.userId).dataDir(USER_SKILLS_DIRNAME)
      : path.join(workspace.scope.dir, USER_SKILLS_DIRNAME);
  if ((await createNodeSkillSource({ dir: base }).dirOf?.(resource.name)) == null) {
    const layers =
      workspace === undefined
        ? userSkillLayers(access.runtime, access.userId)
        : workspaceSkillLayers(workspace);
    const external = layers.find((one) => one.origin === resource.origin && !one.managed);
    const dir = await external?.source.dirOf?.(resource.name);
    if (dir != null) {
      // 外部技能常以链接挂进目录；以链接指向的真实目录为根，根之内仍不许再有链接。
      return { root: await realpath(dir), editable: false };
    }
  }
  return { root: await resourceFile(base, resource.name), editable: true };
}

export async function resolveResource(access: LibraryAccess, resource: SkillResourceRef) {
  let root: string | null | undefined;
  let editable = false;
  if (resource.kind === 'catalog') {
    root = (await publishedResource(access, resource)).root;
  } else if (resource.origin === 'builtin') {
    root = await createPresetSkills().dirOf?.(resource.name);
  } else {
    ({ root, editable } = await localRoot(access, resource));
  }
  const main = root == null ? null : await findSkillFile(root, SKILL_FILE_NAME);
  if (root == null || main === null) {
    throw new ControlError('SKILL_RESOURCE_MISSING', '技能主正文不存在。请刷新技能目录后重试。');
  }
  await resourceFile(root, path.basename(main));
  return { root, main: path.basename(main), editable, resource };
}
