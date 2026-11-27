import { randomUUID } from 'node:crypto';
import { readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import { catalogAt, catalogItems, pinSnapshot, registeredItems } from './catalog-source.js';
import { resourceDigest } from './document-files.js';
import {
  assertLive,
  exclusive,
  hashOf,
  libraryKey,
  readRecord,
  type LibraryAccess,
} from './library-storage.js';
import type { CatalogItem } from './library-types.js';
import { findSkillFile, SKILL_FILE_NAME } from './source.js';
import { assertInsideManagedRoot } from './managed-path.js';

interface PreviewEntry {
  item: CatalogItem;
  root: string;
}
interface Preview {
  version: 1;
  previewId: string;
  source: string;
  expiresAt: number;
  kind: 'catalog' | 'skill';
  entries: PreviewEntry[];
  managedImport?: string;
}
async function previewEntries(source: string): Promise<Pick<Preview, 'kind' | 'entries'>> {
  if ((await stat(path.join(source, 'catalog.json')).catch(() => null))?.isFile()) {
    return { kind: 'catalog', entries: await catalogAt(source) };
  }
  if ((await findSkillFile(source, SKILL_FILE_NAME)) === null) {
    const nested = path.join(source, 'skills');
    const base = (await stat(nested).catch(() => null))?.isDirectory() ? nested : source;
    const candidates = await readdir(base, { withFileTypes: true });
    const entries: PreviewEntry[] = [];
    for (const candidate of candidates) {
      if (
        candidate.isDirectory() &&
        (await findSkillFile(path.join(base, candidate.name), SKILL_FILE_NAME)) !== null
      ) {
        entries.push(...(await previewEntries(path.join(base, candidate.name))).entries);
      }
    }
    if (entries.length === 0) {
      throw new ControlError(
        'SKILL_IMPORT_INVALID',
        '所选目录没有技能正文或目录索引。请选择完整技能目录后重试。',
      );
    }
    return { kind: 'skill', entries };
  }
  const name = path.basename(source);
  const digest = await resourceDigest(source);
  return {
    kind: 'skill',
    entries: [
      {
        root: source,
        item: {
          name,
          displayName: name,
          categories: [],
          catalogId: 'local-import',
          catalogTitle: '本地导入',
          resource: {
            kind: 'catalog',
            sourceId: hashOf(JSON.stringify(['local-import-v1', name, digest])),
            entryId: name,
            digest,
          },
        },
      },
    ],
  };
}

export async function createImportPreview(
  access: LibraryAccess,
  params: Record<string, unknown>,
  managedImport?: string,
) {
  await cleanupExpiredPreviews(access);
  const source = requiredString(params, 'source');
  if (!path.isAbsolute(source) || !(await stat(source)).isDirectory()) {
    throw new ControlError('INVALID_PARAMS', '导入来源不是有效目录。请重新选择本机文件夹。');
  }
  const facts = await previewEntries(source);
  for (const entry of facts.entries) {
    await pinSnapshot(access, entry.item, entry.root);
  }
  const preview: Preview = {
    version: 1,
    previewId: randomUUID(),
    source,
    expiresAt: Date.now() + 10 * 60_000,
    ...facts,
    ...(managedImport === undefined ? {} : { managedImport }),
  };
  assertLive(access);
  await access.runtime.docs.write(
    libraryKey(access, `previews/${preview.previewId}.json`),
    JSON.stringify(preview),
  );
  return {
    previewId: preview.previewId,
    kind: preview.kind,
    items: facts.entries.map((entry) => entry.item),
    expiresAt: preview.expiresAt,
  };
}

export async function importPreview(access: LibraryAccess, id: string) {
  if (!/^[a-f0-9-]{36}$/u.test(id)) {
    throw new ControlError('INVALID_PARAMS', '导入预览无效。请重新选择文件并预览。');
  }
  const record = await readRecord(access, libraryKey(access, `previews/${id}.json`));
  if (record === null || typeof record.expiresAt !== 'number' || record.expiresAt < Date.now()) {
    throw new ControlError('SKILL_PREVIEW_EXPIRED', '导入预览已失效。请重新预览后确认。');
  }
  const preview = record as unknown as Preview;
  const current = await previewEntries(requiredString(record, 'source'));
  if (
    JSON.stringify(current) !== JSON.stringify({ kind: preview.kind, entries: preview.entries })
  ) {
    throw new ControlError('SKILL_PREVIEW_CHANGED', '导入来源在预览后发生变化。请重新预览后确认。');
  }
  return preview;
}

export async function discardPreview(access: LibraryAccess, params: Record<string, unknown>) {
  const id = requiredString(params, 'previewId');
  if (!/^[a-f0-9-]{36}$/u.test(id)) {
    throw new ControlError('INVALID_PARAMS', '导入预览无效。请重新选择文件并预览。');
  }
  const key = libraryKey(access, `previews/${id}.json`);
  return exclusive(access, key, async () => {
    const record = await readRecord(access, key);
    if (typeof record?.managedImport === 'string') {
      const root = path.join(access.root, 'imports');
      assertInsideManagedRoot(root, record.managedImport);
      if (
        path.dirname(record.managedImport) !== root ||
        !path.basename(record.managedImport).startsWith('.upload-')
      ) {
        throw new ControlError(
          'SKILL_STATE_INVALID',
          '导入暂存记录无效。请保留原文件并重新选择来源。',
        );
      }
      await rm(record.managedImport, { recursive: true, force: true });
    }
    assertLive(access);
    await access.runtime.docs.delete(key);
    return { discarded: true };
  });
}

export async function registerCatalog(access: LibraryAccess, params: Record<string, unknown>) {
  const preview = await importPreview(access, requiredString(params, 'previewId'));
  if (preview.kind !== 'catalog') {
    throw new ControlError('SKILL_CATALOG_INVALID', '所选内容是单份技能。请使用创建本地副本操作。');
  }
  return exclusive(access, libraryKey(access, 'sources.json'), async () => {
    const items = new Map(
      (await registeredItems(access)).map((item) => [item.resource.sourceId, item]),
    );
    for (const entry of preview.entries) {
      items.set(entry.item.resource.sourceId, entry.item);
    }
    assertLive(access);
    await access.runtime.docs.write(
      libraryKey(access, 'sources.json'),
      JSON.stringify({ version: 1, items: [...items.values()] }),
    );
    return { items: preview.entries.map((entry) => entry.item) };
  });
}

export async function listCatalog(access: LibraryAccess, params: Record<string, unknown>) {
  if (params.scope === 'remote') {
    return { status: 'unconnected', items: [], reason: 'provider-unavailable' };
  }
  await cleanupExpiredPreviews(access);
  const query = typeof params.query === 'string' ? params.query.trim().toLocaleLowerCase() : '';
  const items = (await catalogItems(access)).filter(
    (item) =>
      (!params.sourceId || item.resource.sourceId === params.sourceId) &&
      (!params.category ||
        params.category === 'all' ||
        item.categories.includes(params.category as never)) &&
      [item.name, item.displayName, item.description, item.author].some((value) =>
        value?.toLocaleLowerCase().includes(query),
      ),
  );
  if (params.sort !== undefined && !['name', 'updated'].includes(String(params.sort))) {
    throw new ControlError('INVALID_PARAMS', '该排序方式不可用。请选择名称或更新时间。');
  }
  items.sort((a, b) =>
    params.sort === 'updated'
      ? (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')
      : a.displayName.localeCompare(b.displayName, 'zh-CN'),
  );
  return { status: items.length === 0 ? 'empty' : 'ready', items, total: items.length };
}

/** 只回收有有效归属记录的过期预览；历史快照可能被定义引用，不能随暂存删除。 */
async function cleanupExpiredPreviews(access: LibraryAccess) {
  for (const key of await access.runtime.docs.list(libraryKey(access, 'previews'))) {
    const record = await readRecord(access, key).catch(() => null);
    if (record === null || typeof record.expiresAt !== 'number' || record.expiresAt >= Date.now()) {
      continue;
    }
    if (
      typeof record.previewId !== 'string' ||
      key !== libraryKey(access, `previews/${record.previewId}.json`)
    ) {
      continue;
    }
    await discardPreview(access, { previewId: record.previewId });
  }
}
