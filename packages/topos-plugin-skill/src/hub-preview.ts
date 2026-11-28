import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import { extractArchive } from './archive.js';
import { ArchiveError } from './archive-common.js';
import { hubAdapter } from './hub-adapter.js';
import { hubSource } from './hub-sources.js';
import { validateHubPackage } from './hub-validation.js';
import { pinSnapshot } from './catalog-source.js';
import { resourceDigest } from './document-files.js';
import {
  assertLive,
  hashOf,
  libraryKey,
  readRecord,
  type LibraryAccess,
} from './library-storage.js';
import type { CatalogItem } from './library-types.js';
import type { HubSkill, HubSource } from './hub-types.js';

export interface SavedHubPreview {
  version: 1;
  source: HubSource;
  item: HubSkill;
  catalog: CatalogItem;
  main: string;
  expiresAt: number;
}
async function packageRoot(root: string) {
  const files = await readdir(root);
  if (files.some((one) => one.toLowerCase() === 'skill.md')) {
    return root;
  }
  if (files.length === 1) {
    return path.join(root, files[0]!);
  }
  throw new ControlError(
    'HUB_PACKAGE_INVALID',
    '技能包缺少顶层 SKILL.md。请联系来源维护者修正技能包。',
  );
}
export async function previewHubSkill(access: LibraryAccess, params: Record<string, unknown>) {
  const source = await hubSource(access, requiredString(params, 'sourceId'));
  const slug = requiredString(params, 'slug');
  const adapter = hubAdapter(access.context, source);
  const owner = typeof params.owner === 'string' ? params.owner : undefined;
  const item = await adapter.detail(slug, owner);
  if (owner && item.owner && item.owner.toLowerCase() !== owner.toLowerCase()) {
    throw new ControlError(
      'HUB_OWNER_MISMATCH',
      '技能发布者与所选条目不一致。请刷新目录后重新选择。',
    );
  }
  const version = typeof params.version === 'string' ? params.version : item.version;
  if (!version) {
    throw new ControlError('HUB_VERSION_MISSING', '技能没有可安装版本。请刷新来源或选择其他技能。');
  }
  const archive = await adapter.download(slug, version, owner);
  if (archive.length > 64 * 1024 * 1024) {
    throw new ControlError('HUB_PACKAGE_LIMIT', '技能包超过 64 MB。请选择较小的技能包。');
  }
  const parent = path.join(access.root, 'hub-staging');
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(path.join(parent, 'preview-'));
  try {
    const file = path.join(staging, 'skill.zip');
    await writeFile(file, archive);
    const output = path.join(staging, 'unpacked');
    await extractArchive(file, output, { maxEntries: 2000, maxBytes: 64 * 1024 * 1024 });
    const root = await packageRoot(output);
    const validated = await validateHubPackage(root);
    const digest = await resourceDigest(root);
    const catalog: CatalogItem = {
      name: validated.name,
      displayName: item.name,
      description: item.summary || validated.description,
      version,
      categories: [],
      catalogId: `hub-${source.id}`,
      catalogTitle: source.name,
      resource: {
        kind: 'catalog',
        sourceId: hashOf(JSON.stringify(['hub-v1', source.id, item.owner ?? '', slug])),
        entryId: validated.name,
        digest,
      },
    };
    await pinSnapshot(access, catalog, root);
    const previewId = randomUUID();
    const saved: SavedHubPreview = {
      version: 1,
      source,
      item: { ...item, version },
      catalog,
      main: validated.main,
      expiresAt: Date.now() + 10 * 60_000,
    };
    assertLive(access);
    await access.runtime.docs.write(
      libraryKey(access, `hub-previews/${previewId}.json`),
      JSON.stringify(saved),
    );
    return { previewId, ...saved, body: validated.body, files: validated.files };
  } catch (error) {
    if (error instanceof ControlError || access.context.signal?.aborted) {
      throw error;
    }
    if (error instanceof ArchiveError) {
      throw new ControlError(
        'HUB_PACKAGE_INVALID',
        `${error.message} 请联系来源维护者修正技能包后重试。`,
      );
    }
    throw new ControlError(
      'HUB_PACKAGE_UNAVAILABLE',
      '技能包无法读取或暂存，内容可能损坏或本机存储不可写。请检查磁盘空间，或联系来源维护者修正技能包后重试。',
    );
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
export async function readHubPreview(access: LibraryAccess, id: string): Promise<SavedHubPreview> {
  if (!/^[a-f0-9-]{36}$/u.test(id)) {
    throw new ControlError('INVALID_PARAMS', '技能预览无效。请重新预览。');
  }
  const saved = await readRecord(access, libraryKey(access, `hub-previews/${id}.json`));
  if (saved === null || Number(saved.expiresAt) < Date.now()) {
    throw new ControlError('HUB_PREVIEW_EXPIRED', '技能预览已过期。请重新阅读后安装。');
  }
  const result = saved as unknown as SavedHubPreview;
  const source = await hubSource(access, result.source.id);
  if (source.baseUrl !== result.source.baseUrl || source.kind !== result.source.kind) {
    throw new ControlError('HUB_SOURCE_CHANGED', '技能源已变更。请重新阅读后安装。');
  }
  return result;
}
