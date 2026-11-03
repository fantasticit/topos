export const THEME_ROLES = [
  'background',
  'foreground',
  'muted',
  'accent',
  'card',
  'border',
  'brand',
] as const;
export type ThemeRole = (typeof THEME_ROLES)[number];
export type ColorScheme = 'light' | 'dark';
export type Surface = Record<ThemeRole, string> & {
  readonly subtle: string;
  /**
   * **弱底**：选中项、被激活的那一格。
   *
   * 单开一档而不是让组件库从主色派生：主色接的是品牌色（灰阶），而 antd 按主色算出
   * 的"浅色调"从近黑派生出来仍是深灰——实测 `controlItemBgActive` 是 `#5e5e5e`，
   * 于是下拉里选中的那一项成了深灰底配黑字，对比度 2.5。
   */
  readonly fill: string;
  /** 弱底再深一档：hover 在选中项之上。 */
  readonly fillHover: string;
  /** 开关选中轨道独立于品牌主色，白手柄与亮暗表面均须达到 3:1。 */
  readonly switchTrack: string;
  readonly switchTrackHover: string;
};

/** 常态对白手柄 4.63:1、暗色弱底 3.34:1；悬停分别为 3.72:1、4.15:1。 */
export const SWITCH_TRACK = {
  normal: 'hsl(178 70% 30%)',
  hover: 'hsl(178 70% 34%)',
} as const;

/** 弱底两档。与 `tokens.css` 的 `--hover-bg` / `--active-bg` 同一意图，只是这里要不透明色值。 */
const FILL: Record<ColorScheme, { fill: string; fillHover: string }> = {
  light: { fill: '0 0% 92%', fillHover: '0 0% 87%' },
  dark: { fill: '0 0% 17%', fillHover: '0 0% 22%' },
};

/** 与 `tokens.css` 同一套 HSL 通道；antd 需要可解析色，不能写 `var(--*)`。 */
const CHANNEL: Record<ColorScheme, Record<ThemeRole, string>> = {
  light: {
    background: '240 6% 95%',
    foreground: '240 6% 11%',
    muted: '240 6% 91%',
    accent: '240 6% 11%',
    card: '0 0% 100%',
    border: '240 6% 88%',
    brand: '240 6% 11%',
  },
  dark: {
    background: '0 0% 0%',
    foreground: '240 6% 96%',
    muted: '240 6% 15%',
    accent: '240 6% 96%',
    card: '240 6% 11%',
    border: '240 6% 20%',
    brand: '240 6% 96%',
  },
};

export function nextScheme(current: ColorScheme): ColorScheme {
  return current === 'light' ? 'dark' : 'light';
}

export function contrastPair(_scheme: ColorScheme): {
  foreground: ThemeRole;
  background: ThemeRole;
} {
  return { foreground: 'foreground', background: 'background' };
}

export function surfaceOf(scheme: ColorScheme): Surface {
  const channel = CHANNEL[scheme];
  return {
    background: cssHsl(channel.background),
    foreground: cssHsl(channel.foreground),
    muted: cssHsl(channel.muted),
    accent: cssHsl(channel.accent),
    card: cssHsl(channel.card),
    border: cssHsl(channel.border),
    brand: cssHsl(channel.brand),
    subtle: cssHsl('0 0% 54%'),
    fill: cssHsl(FILL[scheme].fill),
    fillHover: cssHsl(FILL[scheme].fillHover),
    switchTrack: SWITCH_TRACK.normal,
    switchTrackHover: SWITCH_TRACK.hover,
  };
}

function cssHsl(channel: string): string {
  return `hsl(${channel})`;
}
