/**
 * 目录行上的通用文件来源（U15，design §23.19）。**宽进**：缺标识 / 标题 / 列举 / 取内容方法
 * 的那一份整条丢；方法名不在该插件自己的 control 清单里也丢——平台只经本插件的方法取它的文件。
 */
export interface PluginCatalogFileSource {
  readonly id: string;
  readonly title: string;
  readonly list: string;
  readonly read: string;
  readonly originalDownload?: boolean | undefined;
  readonly thumbnail?: string | undefined;
  readonly explain?: string | undefined;
  readonly reveal?: string | undefined;
  /** 「在……中查看」打开的本插件 route 槽界面；不是本插件声明的 route 槽即丢掉这一格。 */
  readonly surface?: string | undefined;
}

const OPTIONAL = ['thumbnail', 'explain', 'reveal'] as const;

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function sourceOf(
  value: unknown,
  controls: readonly string[],
  routes: readonly string[],
): PluginCatalogFileSource | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const row = value as Record<string, unknown>;
  const declared = (field: string) => {
    const method = textOf(row[field]);
    return method !== undefined && controls.includes(method) ? method : undefined;
  };
  const id = textOf(row.id);
  const title = textOf(row.title);
  const list = declared('list');
  const read = declared('read');
  if (id === undefined || title === undefined || list === undefined || read === undefined) {
    return null;
  }
  const optional = Object.fromEntries(
    OPTIONAL.flatMap((field) => {
      const method = declared(field);
      return method === undefined ? [] : [[field, method]];
    }),
  ) as Pick<PluginCatalogFileSource, (typeof OPTIONAL)[number]>;
  const surface = textOf(row.surface);
  return {
    id,
    title,
    list,
    read,
    ...(row.originalDownload === true ? { originalDownload: true } : {}),
    ...optional,
    ...(surface !== undefined && routes.includes(surface) ? { surface } : {}),
  };
}

export function catalogFileSourcesOf(
  value: unknown,
  controls: readonly string[],
  routes: readonly string[] = [],
): readonly PluginCatalogFileSource[] {
  return (Array.isArray(value) ? value : []).flatMap((item) => {
    const parsed = sourceOf(item, controls, routes);
    return parsed === null ? [] : [parsed];
  });
}
