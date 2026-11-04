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
/** 开关的白色手柄需要独立的深蓝轨道，不跟随正文链接的亮暗主色。 */
export const SWITCH_BLUE = 'hsl(211 100% 44%)';
export type Surface = Record<ThemeRole, string> & {
  readonly subtle: string;
  /**
   * **弱底**：选中项、被激活的那一格。
   *
   * 单开一档而不是让组件库从主色派生：内置蓝色与用户皮肤的主色都可能让
   * 选中项的底与文字对比不足。弱底按表面角色固定，保证内容可读。
   */
  readonly fill: string;
  /** 弱底再深一档：hover 在选中项之上。 */
  readonly fillHover: string;
};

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
    brand: '211 100% 40%',
  },
  dark: {
    background: '0 0% 0%',
    foreground: '240 6% 96%',
    muted: '240 6% 15%',
    accent: '240 6% 96%',
    card: '240 6% 11%',
    border: '240 6% 20%',
    brand: '211 100% 64%',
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
  };
}

function cssHsl(channel: string): string {
  return `hsl(${channel})`;
}
