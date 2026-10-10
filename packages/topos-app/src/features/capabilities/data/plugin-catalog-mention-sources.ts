/**
 * 目录行上的通用 `@` 候选来源（design §23.22）。**宽进**：缺标识 / 标题 / 列举方法的那一份整条丢；
 * 列举方法不在该插件自己的 control 清单里也丢——平台只经本插件的方法取它的候选。
 */
export interface PluginCatalogMentionSource {
  readonly id: string;
  readonly title: string;
  readonly hint?: string | undefined;
  readonly list: string;
  /** `recipient`：选中即作为这一句的收件人放到草稿开头；缺省在光标处插一条提及。 */
  readonly insert?: 'recipient' | undefined;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function sourceOf(value: unknown, controls: readonly string[]): PluginCatalogMentionSource | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const row = value as Record<string, unknown>;
  const id = textOf(row.id);
  const title = textOf(row.title);
  const list = textOf(row.list);
  if (id === undefined || title === undefined || list === undefined || !controls.includes(list)) {
    return null;
  }
  const hint = textOf(row.hint);
  return {
    id,
    title,
    list,
    ...(hint === undefined ? {} : { hint }),
    ...(row.insert === 'recipient' ? { insert: 'recipient' as const } : {}),
  };
}

export function catalogMentionSourcesOf(
  value: unknown,
  controls: readonly string[],
): readonly PluginCatalogMentionSource[] {
  return (Array.isArray(value) ? value : []).flatMap((item) => {
    const parsed = sourceOf(item, controls);
    return parsed === null ? [] : [parsed];
  });
}
