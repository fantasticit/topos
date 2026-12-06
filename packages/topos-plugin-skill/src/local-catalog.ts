import { localSkillSummary } from './local-skill-summary.js';
import { recoverHubTransactions } from './hub-install.js';
import path from 'node:path';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import { COPY_MARKER, readResourceBytes } from './document-files.js';
import { userSkillLayers, workspaceSkillLayers } from './skill-layers.js';
import { readSkillState } from './state.js';
import {
  workspaceOf,
  assertLive,
  exclusive,
  libraryKey,
  type LibraryAccess,
} from './library-storage.js';
import { SKILL_CATEGORIES, type CatalogItem, type SkillResourceRef } from './library-types.js';
import { listCopyStatuses } from './copy-control.js';
import { publishedResource } from './catalog-source.js';
import { resourceRef } from './resource-ref.js';

async function display(access: LibraryAccess, root: string, fallback: string) {
  for (const name of [COPY_MARKER, 'skill.json', '_skillhub_meta.json']) {
    try {
      const bytes = await readResourceBytes(root, name, 64 * 1024);
      const metadata = bytes === null ? {} : JSON.parse(bytes.toString('utf8'));
      if (typeof metadata.displayName === 'string') {
        let source: CatalogItem | undefined;
        if (name === COPY_MARKER && metadata.from !== undefined) {
          try {
            const from = resourceRef(metadata.from);
            if (from.kind === 'catalog') {
              source = (await publishedResource(access, from)).item;
            }
          } catch {
            /* 来源缺失不改变副本显示名，也不伪造来源关系。 */
          }
        }
        const categories =
          source?.categories ??
          SKILL_CATEGORIES.filter(
            (one) => Array.isArray(metadata.categories) && metadata.categories.includes(one),
          );
        return {
          displayName: metadata.displayName as string,
          categories,
          ...(source === undefined
            ? {}
            : {
                source,
                description: source.description,
                author: source.author,
                version: source.version,
                updatedAt: source.updatedAt,
              }),
        };
      }
    } catch {
      /* 可选展示元数据不扩大读取范围，也不阻断正文。 */
    }
  }
  return { displayName: fallback };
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
  const workspaceId =
    params.scope === 'workspace' ? requiredString(params, 'workspaceId') : undefined;
  const workspace = workspaceId === undefined ? undefined : await workspaceOf(access, workspaceId);
  await exclusive(access, libraryKey(access, 'copy-lock.json'), async () => {
    await recoverHubTransactions(access.runtime.layout.user(access.userId).dataDir('skills'));
    if (workspace !== undefined) {
      await recoverHubTransactions(path.join(workspace.scope.dir, 'skills'));
    }
  });
  // 由低到高逐层登记，同名的后者覆盖前者：生效的那一份与模型取到的是同一份（`skill-layers.ts`）。
  const allLayers = [
    ...(workspace === undefined
      ? userSkillLayers(access.runtime, access.userId)
      : workspaceSkillLayers(workspace)),
  ].reverse();
  const { disabled, error } = await readSkillState(access.runtime.docs, access.userId);
  const indexed = new Map<
    string,
    {
      name: string;
      displayName: string;
      enabled: boolean;
      resource: SkillResourceRef;
      source?: CatalogItem;
    }
  >();
  for (const layer of allLayers) {
    for (const name of await layer.source.list()) {
      const dir = await layer.source.dirOf?.(name);
      indexed.set(name, {
        name,
        ...(dir == null
          ? { displayName: name }
          : { ...(await display(access, dir, name)), ...(await localSkillSummary(dir)) }),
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
