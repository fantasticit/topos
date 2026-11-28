import type { PluginControlContext } from '@topos/plugin-node-api';
import type { HubPage, HubQuery, HubSkill, HubSource } from './hub-types.js';
import { hubHttp, record, text, array } from './hub-http.js';
import { ControlError } from '@topos/core/plugin-control';

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}
function objectOrEmpty(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? record(value) : {};
}
function categoriesOf(raw: Record<string, unknown>): readonly string[] {
  if (Array.isArray(raw.categories)) {
    return raw.categories.filter((one): one is string => typeof one === 'string');
  }
  const category = text(raw.category);
  return category === undefined ? [] : [category];
}
function itemMetadata(source: HubSource, raw: Record<string, unknown>) {
  const stats = raw.stats == null ? raw : objectOrEmpty(raw.stats);
  const version =
    text(objectOrEmpty(raw.latestVersion).version) ??
    text(objectOrEmpty(raw.tags).latest) ??
    text(raw.version);
  const owner =
    source.kind === 'tencent-skillhub'
      ? (text(objectOrEmpty(raw.namespace).handle) ?? text(raw.ownerName))
      : text(raw.ownerHandle);
  const publisherName = text(raw.publisherName);
  const downloads = count(stats.downloads);
  const installs = count(stats.installs);
  const createdAt = count(raw.createdAt ?? raw.created_at);
  const updatedAt = count(raw.updatedAt ?? raw.updated_at);
  return {
    ...(createdAt === undefined ? {} : { createdAt }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(version === undefined ? {} : { version }),
    ...(owner === undefined ? {} : { owner }),
    ...(publisherName === undefined ? {} : { publisherName }),
    ...(downloads === undefined ? {} : { downloads }),
    ...(installs === undefined ? {} : { installs }),
  };
}
export function hubItem(source: HubSource, value: unknown): HubSkill {
  const raw = record(value);
  const slug = text(raw.slug);
  if (!slug || slug.length > 256 || [...slug].some((char) => char.charCodeAt(0) < 32)) {
    throw new ControlError('HUB_RESPONSE_INVALID', '来源返回无效的技能标识。请刷新后重试。');
  }
  return {
    sourceId: source.id,
    slug,
    name: text(raw.displayName) ?? text(raw.name) ?? slug,
    summary:
      text(raw.summary_zh) ??
      text(raw.summary) ??
      text(raw.description_zh) ??
      text(raw.description) ??
      '',
    ...itemMetadata(source, raw),
    categories: categoriesOf(raw),
  };
}
function browseSort(query: HubQuery): string | undefined {
  if (query.query?.trim()) {
    return undefined;
  }
  return query.sort === 'updated' ? 'updated' : 'downloads';
}
export interface HubAdapter {
  categories(): Promise<readonly { id: string; label: string }[]>;
  list(query: HubQuery): Promise<HubPage>;
  detail(slug: string, owner?: string): Promise<HubSkill>;
  versions(slug: string, owner?: string): Promise<readonly string[]>;
  download(slug: string, version: string, owner?: string): Promise<Uint8Array>;
}
function categoryRows(value: unknown, tencent: boolean) {
  return array(value).map((one) => {
    const raw = record(one);
    const id = text(tencent ? raw.key : raw.slug);
    const label = text(tencent ? raw.name : raw.label);
    if (!id || !label) {
      throw new ControlError('HUB_RESPONSE_INVALID', '来源分类数据无效。请刷新来源后重试。');
    }
    return { id, label };
  });
}
function versionsOf(raw: Record<string, unknown>) {
  return array(raw.items ?? raw.versions)
    .map((one) => text(record(one).version))
    .filter((one): one is string => one !== undefined);
}
async function allVersions(http: ReturnType<typeof hubHttp>, slug: string, owner?: string) {
  const result: string[] = [];
  const visited = new Set<string>();
  let cursor: string | undefined;
  do {
    const raw = await http.json(`/api/v1/skills/${encodeURIComponent(slug)}/versions`, {
      ownerHandle: owner,
      limit: '200',
      cursor,
    });
    result.push(...versionsOf(raw));
    cursor = text(raw.nextCursor);
    if (cursor && (visited.has(cursor) || visited.size >= 10)) {
      throw new ControlError(
        'HUB_PAGINATION_INVALID',
        '来源版本分页无法继续。请稍后重试或联系来源维护者。',
      );
    }
    if (cursor) {
      visited.add(cursor);
    }
  } while (cursor);
  return [...new Set(result)];
}
function tencent(context: PluginControlContext, source: HubSource): HubAdapter {
  const http = hubHttp(context, source);
  return {
    async categories() {
      return categoryRows((await http.json('/api/v1/categories')).items, true);
    },
    async list(query) {
      const page = Number(query.page ?? '1');
      if (!Number.isSafeInteger(page) || page < 1) {
        throw new ControlError('INVALID_PARAMS', '来源页码无效。请从第一页重新加载。');
      }
      const response = await http.json('/api/skills', {
        keyword: query.query,
        category: query.category === 'all' ? undefined : query.category,
        sortBy: query.sort === 'updated' ? 'updated_at' : 'downloads',
        order: 'desc',
        pageSize: '24',
        page: String(page),
      });
      if (response.code !== 0) {
        throw new ControlError('HUB_RESPONSE_INVALID', '技能来源未能返回目录。请稍后重试。');
      }
      const data = record(response.data);
      const items = array(data.skills).map((one) => hubItem(source, one));
      const more = typeof data.total === 'number' ? page * 24 < data.total : items.length === 24;
      return { items, next: more ? String(page + 1) : null };
    },
    async detail(slug, owner) {
      const raw = await http.json(`/api/v1/skills/${encodeURIComponent(slug)}`);
      return hubItem(source, {
        ...record(raw.skill),
        latestVersion: raw.latestVersion,
        namespace: raw.namespace,
        ownerName: text(record(raw.skill).ownerName) ?? owner,
        publisherName: text(objectOrEmpty(raw.owner).displayName),
      });
    },
    async versions(slug) {
      return versionsOf(await http.json(`/api/v1/skills/${encodeURIComponent(slug)}/versions`));
    },
    download: (slug, version) =>
      http.bytes('/api/v1/download', { slug, version }, 64 * 1024 * 1024),
  };
}
function clawhub(context: PluginControlContext, source: HubSource): HubAdapter {
  const http = hubHttp(context, source);
  return {
    async categories() {
      return categoryRows((await http.json('/api/v1/skills/-/categories')).categories, false);
    },
    async list(query) {
      const search = Boolean(query.query?.trim());
      const raw = await http.json(search ? '/api/v1/search' : '/api/v1/skills', {
        q: query.query,
        category: query.category === 'all' ? undefined : query.category,
        limit: '24',
        cursor: search ? undefined : query.page,
        sort: browseSort(query),
      });
      return {
        items: array(search ? raw.results : raw.items).map((one) => hubItem(source, one)),
        next: search ? null : (text(raw.nextCursor) ?? null),
      };
    },
    async detail(slug, owner) {
      const raw = await http.json(`/api/v1/skills/${encodeURIComponent(slug)}`, {
        ownerHandle: owner,
      });
      return hubItem(source, {
        ...record(raw.skill),
        latestVersion: raw.latestVersion,
        ownerHandle: raw.owner ? record(raw.owner).handle : owner,
      });
    },
    versions: (slug, owner) => allVersions(http, slug, owner),
    download: (slug, version, owner) =>
      http.bytes('/api/v1/download', { slug, version, ownerHandle: owner }, 64 * 1024 * 1024),
  };
}
export function hubAdapter(context: PluginControlContext, source: HubSource): HubAdapter {
  const adapter =
    source.kind === 'tencent-skillhub' ? tencent(context, source) : clawhub(context, source);
  const wrap =
    <A extends unknown[], T>(operation: (...args: A) => Promise<T>) =>
    async (...args: A): Promise<T> => {
      try {
        return await operation(...args);
      } catch (error) {
        if (error instanceof ControlError && error.code === 'HUB_RESPONSE_INVALID') {
          const protocol = source.kind === 'tencent-skillhub' ? '腾讯 SkillHub' : 'ClawHub 兼容';
          throw new ControlError(
            'HUB_RESPONSE_INVALID',
            `来源格式与${protocol}协议不兼容。请在“管理来源”中检查协议类型与地址，或联系来源维护者。`,
          );
        }
        throw error;
      }
    };
  return {
    categories: wrap(adapter.categories),
    list: wrap(adapter.list),
    detail: wrap(adapter.detail),
    versions: wrap(adapter.versions),
    download: wrap(adapter.download),
  };
}
