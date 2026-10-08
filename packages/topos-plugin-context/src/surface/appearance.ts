/**
 * 跟随 App 的外观：明暗档、字体与字号。取值来自平台的 `appearance.tokens`，读不到就保持
 * 缺省（亮色、系统字体、14px）——界面照常可用，只是不跟随用户的外观设置。
 */
const APP_DEFAULT_SANS = 'ui-sans-serif, system-ui, sans-serif';

export function applyAppearance(value: unknown): void {
  const appearance =
    typeof value === 'object' && value !== null
      ? (value as { readonly appearance?: unknown }).appearance
      : undefined;
  if (typeof appearance !== 'object' || appearance === null) {
    return;
  }
  const row = appearance as Readonly<Record<string, unknown>>;
  const root = document.documentElement;
  if (row.scheme === 'light' || row.scheme === 'dark') {
    // 只切 token，不切 `color-scheme`：与宿主不一致时 iframe 会被画上不透明底色。
    root.dataset.scheme = row.scheme;
  }
  // App 的缺省正文字体（与 App 的 `DEFAULT_APPEARANCE.font` 同一串）落回本界面的缺省栈。
  if (typeof row.font === 'string' && row.font.trim() !== '' && row.font !== APP_DEFAULT_SANS) {
    root.style.setProperty('--font', row.font);
  }
  if (typeof row.typeSize === 'number' && Number.isFinite(row.typeSize) && row.typeSize > 0) {
    root.style.setProperty('--type-size', `${String(row.typeSize)}px`);
  }
}
