import { mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ControlError } from '@topos/core/plugin-control';

import { BUILTIN_ASSETS_DIR } from './assets.js';
import { parseCatalog, parseCatalogItem } from './catalog-schema.js';
import { DEFAULT_MAX_ENTRIES } from './archive-common.js';
import {
  listResourceFiles,
  readResourceBytes,
  resourceDigest,
  resourceFile,
  MAX_RESOURCE_BYTES,
} from './document-files.js';
import {
  assertLive,
  exclusive,
  hashOf,
  libraryKey,
  readRecord,
  snapshotRoot,
  type LibraryAccess,
} from './library-storage.js';
import type { CatalogItem, PublishedSkillRef } from './library-types.js';
import { findSkillFile, SKILL_FILE_NAME } from './source.js';

export async function catalogAt(root: string): Promise<{ item: CatalogItem; root: string }[]> {
  const bytes = await readResourceBytes(root, 'catalog.json');
  if (bytes === null) {
    throw new ControlError('SKILL_CATALOG_INVALID', '技能目录索引过大。请减少条目后重试。');
  }
  const catalog = parseCatalog(JSON.parse(bytes.toString('utf8')));
  const resources: { item: CatalogItem; root: string }[] = [];
  let totalBytes = bytes.length;
  let totalFiles = 1;
  for (const { directory, id, ...entry } of catalog.entries) {
    const dir = await resourceFile(root, directory);
    const listing = await listResourceFiles(dir);
    totalBytes += listing.files.reduce((sum, file) => sum + file.bytes, 0);
    totalFiles += listing.files.length;
    if (listing.truncated || totalFiles > DEFAULT_MAX_ENTRIES || totalBytes > MAX_RESOURCE_BYTES) {
      throw new ControlError(
        'SKILL_RESOURCE_LIMIT',
        '目录包超过文件数量或 256 MB 限制。请减少内容后重试。',
      );
    }
    if ((await findSkillFile(dir, SKILL_FILE_NAME)) === null) {
      throw new ControlError(
        'SKILL_CATALOG_INVALID',
        '目录中的技能缺少主正文。请补齐文件后重新导入。',
      );
    }
    const resource: PublishedSkillRef = {
      kind: 'catalog',
      sourceId: hashOf(JSON.stringify(['catalog-entry-v1', catalog.id, id])),
      entryId: id,
      digest: await resourceDigest(dir),
    };
    resources.push({
      item: { ...entry, catalogId: catalog.id, catalogTitle: catalog.title, resource },
      root: dir,
    });
  }
  return resources;
}

export async function builtinCatalog() {
  if (!(await stat(path.join(BUILTIN_ASSETS_DIR, 'catalog.json')).catch(() => null))?.isFile()) {
    return [];
  }
  return catalogAt(BUILTIN_ASSETS_DIR);
}

export function revisionKey(access: LibraryAccess, ref: PublishedSkillRef): string {
  if (!/^[a-f0-9]{64}$/u.test(ref.sourceId)) {
    throw new ControlError('SKILL_RESOURCE_MISSING', '技能来源不存在。请刷新目录后重试。');
  }
  snapshotRoot(access, ref.digest);
  return libraryKey(access, `revisions/${ref.sourceId}/${ref.digest}.json`);
}

export async function registeredItems(access: LibraryAccess): Promise<CatalogItem[]> {
  const state = await readRecord(access, libraryKey(access, 'sources.json'));
  if (state === null) {
    return [];
  }
  if (!Array.isArray(state.items)) {
    throw new ControlError('SKILL_STATE_INVALID', '目录来源索引损坏。请恢复有效备份后重试。');
  }
  return state.items.map(parseCatalogItem);
}

export async function catalogItems(access: LibraryAccess): Promise<CatalogItem[]> {
  const bundled = (await builtinCatalog()).map((one) => one.item);
  const imported = await registeredItems(access);
  const result = new Map(bundled.map((item) => [item.resource.sourceId, item]));
  for (const item of imported) {
    result.set(item.resource.sourceId, item);
  }
  return [...result.values()];
}

/** 按受限清单复制原始字节；不沿软链复制，不执行包内代码。 */
export async function copyResourceFiles(
  access: LibraryAccess,
  root: string,
  target: string,
  omit?: string,
): Promise<void> {
  const { files, truncated } = await listResourceFiles(root);
  if (truncated) {
    throw new ControlError('SKILL_RESOURCE_LIMIT', '文件清单不完整。请减少技能内容后重试。');
  }
  let total = 0;
  for (const file of files) {
    if (file.path === omit) {
      continue;
    }
    assertLive(access);
    const bytes = await readResourceBytes(root, file.path, MAX_RESOURCE_BYTES - total);
    if (bytes === null) {
      throw new ControlError('SKILL_RESOURCE_LIMIT', '技能内容过大或已变更。请重新预览。');
    }
    total += bytes.length;
    const destination = path.join(target, file.path);
    await mkdir(path.dirname(destination), { recursive: true });
    const info = await stat(await resourceFile(root, file.path));
    await writeFile(destination, bytes, { flag: 'wx', mode: info.mode & 0o777 });
  }
}

export async function pinSnapshot(
  access: LibraryAccess,
  item: CatalogItem,
  root: string,
): Promise<void> {
  const destination = snapshotRoot(access, item.resource.digest);
  await exclusive(
    access,
    libraryKey(access, `snapshot-locks/${item.resource.digest}.json`),
    async () => {
      await mkdir(path.dirname(destination), { recursive: true });
      if ((await stat(destination).catch(() => null)) === null) {
        const staging = await mkdtemp(path.join(path.dirname(destination), '.staging-'));
        try {
          await copyResourceFiles(access, root, staging);
          if ((await resourceDigest(staging)) !== item.resource.digest) {
            throw new ControlError(
              'SKILL_PREVIEW_CHANGED',
              '技能内容发生变化。请重新预览后再确认。',
            );
          }
          assertLive(access);
          await rename(staging, destination);
        } finally {
          await rm(staging, { recursive: true, force: true });
        }
      }
      if ((await resourceDigest(destination)) !== item.resource.digest) {
        throw new ControlError(
          'SKILL_SNAPSHOT_INVALID',
          '已保存的技能内容校验失败。请保留原文件并重新导入来源。',
        );
      }
      assertLive(access);
      await access.runtime.docs.write(
        revisionKey(access, item.resource),
        JSON.stringify({ version: 1, item }),
      );
    },
  );
}

export async function publishedResource(access: LibraryAccess, ref: PublishedSkillRef) {
  const saved = await readRecord(access, revisionKey(access, ref));
  if (saved !== null) {
    const item = parseCatalogItem(saved.item);
    if (
      item?.resource?.sourceId === ref.sourceId &&
      item.resource.digest === ref.digest &&
      (ref.entryId === '' || item.resource.entryId === ref.entryId)
    ) {
      const root = snapshotRoot(access, ref.digest);
      if ((await resourceDigest(root)) === ref.digest) {
        return { item, root };
      }
    }
  }
  const bundled = (await builtinCatalog()).find(
    ({ item }) =>
      item.resource.sourceId === ref.sourceId &&
      item.resource.digest === ref.digest &&
      (ref.entryId === '' || item.resource.entryId === ref.entryId),
  );
  if (bundled !== undefined) {
    return bundled;
  }
  throw new ControlError(
    'SKILL_RESOURCE_MISSING',
    '所选技能来源或修订不存在。请刷新目录并重新选择。',
  );
}
