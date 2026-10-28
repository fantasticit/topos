export interface SurfaceThemePack {
  readonly id: string;
  readonly name: string;
  readonly origin: 'native' | 'builtin' | 'user';
  readonly appearance: 'light' | 'dark';
  readonly [key: string]: unknown;
}

export interface SurfaceAppearance {
  readonly scheme: 'light' | 'dark';
  readonly schemePreference?: 'light' | 'dark' | 'system';
  readonly font: string;
  readonly typeSize: number;
  readonly monoFont: string;
  readonly codeSize: number;
  readonly motion: 'system' | 'reduce';
  readonly fontSmoothing: boolean;
  readonly reduceTransparency?: boolean;
  readonly themeId: string;
}

export function resolvedSchemeOf(
  appearance: Pick<SurfaceAppearance, 'scheme' | 'schemePreference'>,
  systemScheme: SurfaceAppearance['scheme'],
): SurfaceAppearance['scheme'] {
  const preference = appearance.schemePreference ?? appearance.scheme;
  return preference === 'system' ? systemScheme : preference;
}

export interface AppearanceSurfaceSnapshot {
  readonly appearance: SurfaceAppearance;
  readonly translucencyAvailable: boolean;
  readonly themePacks: readonly SurfaceThemePack[];
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

function themePackOf(value: unknown): SurfaceThemePack | null {
  const row = recordOf(value);
  return row !== null &&
    typeof row.id === 'string' &&
    typeof row.name === 'string' &&
    (row.origin === 'native' || row.origin === 'builtin' || row.origin === 'user') &&
    (row.appearance === 'light' || row.appearance === 'dark')
    ? (row as SurfaceThemePack)
    : null;
}

/** surface 对平台 DTO 再做一次防御性解析，不信任跨 realm 消息。 */
export function appearanceSnapshotOf(value: unknown): AppearanceSurfaceSnapshot | null {
  const row = recordOf(value);
  const appearance = recordOf(row?.appearance);
  if (
    row === null ||
    appearance === null ||
    (appearance.scheme !== 'light' && appearance.scheme !== 'dark') ||
    typeof appearance.font !== 'string' ||
    typeof appearance.typeSize !== 'number' ||
    typeof appearance.monoFont !== 'string' ||
    typeof appearance.codeSize !== 'number' ||
    (appearance.motion !== 'system' && appearance.motion !== 'reduce') ||
    typeof appearance.fontSmoothing !== 'boolean' ||
    (appearance.reduceTransparency !== undefined &&
      typeof appearance.reduceTransparency !== 'boolean') ||
    (appearance.schemePreference !== undefined &&
      appearance.schemePreference !== 'light' &&
      appearance.schemePreference !== 'dark' &&
      appearance.schemePreference !== 'system') ||
    typeof appearance.themeId !== 'string'
  ) {
    return null;
  }
  const themePacks = (Array.isArray(row.themePacks) ? row.themePacks : []).flatMap((candidate) => {
    const parsed = themePackOf(candidate);
    return parsed === null ? [] : [parsed];
  });
  return {
    appearance: appearance as unknown as SurfaceAppearance,
    translucencyAvailable: row.translucencyAvailable === true,
    themePacks,
  };
}
