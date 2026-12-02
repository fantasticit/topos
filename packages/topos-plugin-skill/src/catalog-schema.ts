import { assertSafePathSegment } from '@topos/core';
import { asRecord, ControlError, requiredString } from '@topos/core/plugin-control';
import {
  SKILL_CATEGORIES,
  type CatalogDocument,
  type CatalogEntry,
  type CatalogItem,
} from './library-types.js';
import { safeRelative } from './document-files.js';

function entryOf(raw: unknown): CatalogEntry {
  const row = asRecord(raw, '目录条目');
  const categories = row.categories;
  if (!Array.isArray(categories) || !categories.every((one) => typeof one === 'string')) {
    throw new ControlError('INVALID_PARAMS', '技能分类无效。请修正目录包后重新导入。');
  }
  const previous = row.unrecognizedCategories;
  if (
    previous !== undefined &&
    (!Array.isArray(previous) || !previous.every((one) => typeof one === 'string'))
  ) {
    throw new ControlError('INVALID_PARAMS', '目录的分类提示无效。请修正目录包后重试。');
  }
  const unrecognized = [...new Set([...categories, ...(previous ?? [])])].filter(
    (one) => !(SKILL_CATEGORIES as readonly string[]).includes(one),
  );
  const optional: Record<string, string> = {};
  for (const field of ['description', 'author', 'version', 'updatedAt', 'sourceUrl']) {
    if (row[field] !== undefined) {
      optional[field] = requiredString(row, field);
    }
  }
  if (optional.updatedAt !== undefined && !Number.isFinite(Date.parse(optional.updatedAt))) {
    throw new ControlError('INVALID_PARAMS', '目录更新时间无效。请修正目录包后重试。');
  }
  if (optional.sourceUrl !== undefined && !/^https?:\/\//u.test(optional.sourceUrl)) {
    throw new ControlError('INVALID_PARAMS', '目录来源地址无效。请填写有效的网页地址后重试。');
  }
  return {
    id: assertSafePathSegment(requiredString(row, 'id'), 'entry'),
    name: assertSafePathSegment(requiredString(row, 'name'), 'skill'),
    displayName: requiredString(row, 'displayName'),
    directory: safeRelative(requiredString(row, 'directory')),
    categories: SKILL_CATEGORIES.filter((one) => categories.includes(one)),
    ...(unrecognized.length === 0 ? {} : { unrecognizedCategories: unrecognized }),
    ...optional,
  };
}

export function parseCatalog(value: unknown): CatalogDocument {
  const row = asRecord(value, '技能目录');
  if (row.version !== 1 || !Array.isArray(row.entries) || row.entries.length > 2000) {
    throw new ControlError(
      'SKILL_CATALOG_INVALID',
      '技能目录版本或条目数量不受支持。请检查目录包后重试。',
    );
  }
  const entries = row.entries.map(entryOf);
  if (new Set(entries.map((entry) => entry.id)).size !== entries.length) {
    throw new ControlError('SKILL_CATALOG_INVALID', '技能目录包含重复条目。请修正标识后重新导入。');
  }
  return {
    version: 1,
    id: assertSafePathSegment(requiredString(row, 'id'), 'catalog'),
    title: requiredString(row, 'title'),
    entries,
  };
}

export function parseCatalogItem(value: unknown): CatalogItem {
  const row = asRecord(value, '来源条目');
  const resource = asRecord(row.resource, '来源修订');
  if (
    resource.kind !== 'catalog' ||
    typeof resource.sourceId !== 'string' ||
    typeof resource.digest !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(resource.sourceId) ||
    !/^[a-f0-9]{64}$/u.test(resource.digest)
  ) {
    throw new ControlError('SKILL_STATE_INVALID', '技能来源索引损坏。请恢复有效备份后重试。');
  }
  const entry = entryOf({ ...row, id: requiredString(resource, 'entryId'), directory: 'content' });
  const metadata: Record<string, unknown> = { ...entry };
  delete metadata.id;
  delete metadata.directory;
  return {
    ...metadata,
    name: entry.name,
    displayName: entry.displayName,
    categories: entry.categories,
    resource: {
      kind: 'catalog',
      sourceId: resource.sourceId,
      entryId: entry.id,
      digest: resource.digest,
    },
    catalogId: requiredString(row, 'catalogId'),
    catalogTitle: requiredString(row, 'catalogTitle'),
  };
}
