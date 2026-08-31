import type { UiTheme as SkinManifest } from '@topos/ui-extension';

export function asSkins(value: unknown): SkinManifest[] {
  return (Array.isArray(value) ? value : []).flatMap((row) => {
    const skin = asSkin(row);
    return skin === undefined ? [] : [skin];
  });
}

function asSkin(value: unknown): SkinManifest | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  const colors = row.colors;
  if (typeof colors !== 'object' || colors === null) {
    return undefined;
  }
  const palette = colors as Record<string, unknown>;
  if (
    typeof row.id !== 'string' ||
    typeof row.name !== 'string' ||
    (row.appearance !== 'light' && row.appearance !== 'dark') ||
    typeof palette.accent !== 'string' ||
    typeof palette.secondary !== 'string' ||
    typeof palette.surface !== 'string' ||
    typeof palette.text !== 'string'
  ) {
    return undefined;
  }
  return {
    schemaVersion: 1,
    id: row.id,
    name: row.name,
    origin: 'user',
    appearance: row.appearance,
    hero: typeof row.hero === 'string' ? row.hero : null,
    colors: {
      accent: palette.accent,
      secondary: palette.secondary,
      surface: palette.surface,
      text: palette.text,
    },
    ...asExtras(row),
  };
}

/**
 * 主题的排版与色调那四组。**逐项挑，坏的一项当没给**。
 *
 * 挑而不是整块 `as`：这份 JSON 走的是一条 JSON-RPC，而它的源头是**盘上一份用户可写
 * 的 `theme.json`**——宿主那一侧已经拒过一次不合规的，但界面这一层不该建立在
 * 「上游一定校验过」之上。一个坏掉的 `radius` 让整套主题不显示，比让那一档落回缺省
 * 坏得多。
 *
 * **值本身不在这里校验**（分号、越界、非整数那些）：那是宿主与插件那一层的事，
 * 而在这里再写一遍就是同一件事两份实现然后漂移。这里只答「是不是那个类型」。
 */
function asExtras(row: Record<string, unknown>): Partial<SkinManifest> {
  const fonts = row.fonts;
  const picked =
    typeof fonts === 'object' && fonts !== null
      ? {
          ...(typeof (fonts as Record<string, unknown>).sans === 'string'
            ? { sans: (fonts as Record<string, string>).sans }
            : {}),
          ...(typeof (fonts as Record<string, unknown>).mono === 'string'
            ? { mono: (fonts as Record<string, string>).mono }
            : {}),
        }
      : {};
  return {
    ...(Object.keys(picked).length === 0 ? {} : { fonts: picked }),
    ...(typeof row.typeScale === 'number' && Number.isFinite(row.typeScale)
      ? { typeScale: row.typeScale }
      : {}),
    ...(asTable(row.radius, 'number') === undefined
      ? {}
      : { radius: asTable(row.radius, 'number') as Readonly<Record<string, number>> }),
    ...(asTable(row.tones, 'string') === undefined
      ? {}
      : { tones: asTable(row.tones, 'string') as Readonly<Record<string, string>> }),
  };
}

function asTable(value: unknown, kind: 'number' | 'string'): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === kind) {
      out[key] = entry;
    }
  }
  return Object.keys(out).length === 0 ? undefined : out;
}
