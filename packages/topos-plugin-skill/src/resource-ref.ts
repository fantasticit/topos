import path from 'node:path';
import { assertSafePathSegment } from '@topos/core';
import { asRecord, ControlError, requiredString } from '@topos/core/plugin-control';
import { createPresetSkills } from './assets.js';
import { publishedResource } from './catalog-source.js';
import { resourceFile } from './document-files.js';
import { workspaceOf, type LibraryAccess } from './library-storage.js';
import type { SkillResourceRef } from './library-types.js';
import { findSkillFile, SKILL_FILE_NAME, USER_SKILLS_DIRNAME } from './source.js';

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

export async function resolveResource(access: LibraryAccess, resource: SkillResourceRef) {
  let root: string | null | undefined;
  let editable = false;
  if (resource.kind === 'catalog') {
    root = (await publishedResource(access, resource)).root;
  } else if (resource.origin === 'builtin') {
    root = await createPresetSkills().dirOf?.(resource.name);
  } else {
    const base =
      resource.origin === 'user'
        ? access.runtime.layout.user(access.userId).dataDir(USER_SKILLS_DIRNAME)
        : path.join(
            (await workspaceOf(access, resource.workspaceId as string)).scope.dir,
            USER_SKILLS_DIRNAME,
          );
    root = await resourceFile(base, resource.name);
    editable = true;
  }
  const main = root == null ? null : await findSkillFile(root, SKILL_FILE_NAME);
  if (root == null || main === null) {
    throw new ControlError('SKILL_RESOURCE_MISSING', '技能主正文不存在。请刷新技能目录后重试。');
  }
  await resourceFile(root, path.basename(main));
  return { root, main: path.basename(main), editable, resource };
}
