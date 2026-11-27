import path from 'node:path';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import { COPY_MARKER, readResourceBytes } from './document-files.js';
import { createPresetSkills } from './assets.js';
import { createNodeSkillSource, USER_SKILLS_DIRNAME } from './source.js';
import { createUserSkills } from './user-skills.js';
import { readSkillState } from './state.js';
import { workspaceOf, assertLive, type LibraryAccess } from './library-storage.js';
import type { SkillResourceRef } from './library-types.js';
import { listCopyStatuses } from './copy-control.js';

async function display(root: string, fallback: string) {
  for (const name of [COPY_MARKER, 'skill.json', '_skillhub_meta.json']) {
    try {
      const bytes = await readResourceBytes(root, name, 64 * 1024);
      const metadata = bytes === null ? {} : JSON.parse(bytes.toString('utf8'));
      if (typeof metadata.displayName === 'string') {
        return metadata.displayName as string;
      }
    } catch {
      /* 可选展示元数据不扩大读取范围，也不阻断正文。 */
    }
  }
  return fallback;
}

export async function listLocalSkills(access: LibraryAccess, params: Record<string, unknown>) {
  if (
    params.scope !== undefined &&
    !['user', 'workspace', 'remote'].includes(String(params.scope))
  ) {
    throw new ControlError('INVALID_PARAMS', '技能范围无效。请重新选择当前用户或工作区。');
  }
  if (params.scope === 'remote') {
    return { status: 'unconnected', items: [], reason: 'provider-unavailable' };
  }
  await listCopyStatuses(access, params);
  const layers = [
    { origin: 'builtin' as const, source: createPresetSkills() },
    { origin: 'user' as const, source: createUserSkills(access.runtime, access.userId) },
  ];
  const workspaceId =
    params.scope === 'workspace' ? requiredString(params, 'workspaceId') : undefined;
  const workspace = workspaceId === undefined ? undefined : await workspaceOf(access, workspaceId);
  const allLayers: {
    origin: 'builtin' | 'user' | 'workspace';
    source: ReturnType<typeof createPresetSkills>;
  }[] = [...layers];
  if (workspace !== undefined) {
    allLayers.push({
      origin: 'workspace',
      source: createNodeSkillSource({ dir: path.join(workspace.scope.dir, USER_SKILLS_DIRNAME) }),
    });
  }
  const { disabled, error } = await readSkillState(access.runtime.docs, access.userId);
  const indexed = new Map<
    string,
    { name: string; displayName: string; enabled: boolean; resource: SkillResourceRef }
  >();
  for (const layer of allLayers) {
    for (const name of await layer.source.list()) {
      const dir = await layer.source.dirOf?.(name);
      indexed.set(name, {
        name,
        displayName: dir == null ? name : await display(dir, name),
        enabled: !disabled.has(name),
        resource: {
          kind: 'local',
          name,
          origin: layer.origin,
          ...(layer.origin === 'workspace' && workspaceId !== undefined ? { workspaceId } : {}),
        },
      });
    }
  }
  const query = typeof params.query === 'string' ? params.query.toLocaleLowerCase() : '';
  const items = [...indexed.values()].filter((item) =>
    `${item.name} ${item.displayName}`.toLocaleLowerCase().includes(query),
  );
  assertLive(access);
  return {
    status: items.length === 0 ? 'empty' : 'ready',
    items,
    stateError: error,
    total: items.length,
  };
}
