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
type ActionInk = { readonly fill: string; readonly hover: string; readonly active: string };

export type Surface = Record<ThemeRole, string> & {
  /** 内置主题的主操作墨色。自定义皮肤沿用自己的品牌强调色。 */
  readonly actionInk?: ActionInk;
  readonly subtle: string;
  readonly solidCard?: string;
  /**
   * **弱底**：选中项、被激活的那一格。
   *
   * 单开一档而不是让组件库从主色派生：内置配色与用户皮肤的主色都可能让
   * 选中项的底与文字对比不足。弱底按表面角色固定，保证内容可读。
   */
  readonly fill: string;
  /** 弱底再深一档：hover 在选中项之上。 */
  readonly fillHover: string;
};

/** 弱底两档。与 `tokens.css` 的 `--hover-bg` / `--active-bg` 同一意图，只是这里要不透明色值。 */
const FILL: Record<ColorScheme, { fill: string; fillHover: string }> = {
  light: { fill: '0 0% 90%', fillHover: '0 0% 94%' },
  dark: { fill: '0 0% 20%', fillHover: '0 0% 16%' },
};

/** 与 `tokens.css` 同一套 HSL 通道；antd 需要可解析色，不能写 `var(--*)`。 */
const CHANNEL: Record<ColorScheme, Record<Exclude<ThemeRole, 'brand'>, string>> = {
  light: {
    background: '0 0% 96%',
    foreground: '0 0% 13%',
    muted: '0 0% 95%',
    accent: '0 0% 16%',
    card: '0 0% 100%',
    border: '0 0% 85%',
  },
  dark: {
    background: '0 0% 8%',
    foreground: '0 0% 93%',
    muted: '0 0% 13%',
    accent: '0 0% 90%',
    card: '0 0% 8%',
    border: '0 0% 22%',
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
    solidCard: cssHsl(channel.card),
    border: cssHsl(channel.border),
    brand: cssHsl(channel.accent),
    subtle: cssHsl(scheme === 'light' ? '0 0% 40%' : '0 0% 65%'),
    actionInk: actionInkOf(scheme),
    fill: cssHsl(FILL[scheme].fill),
    fillHover: cssHsl(FILL[scheme].fillHover),
  };
}

export function actionInkOf(scheme: ColorScheme): ActionInk {
  return {
    fill: cssHsl(CHANNEL[scheme].accent),
    hover: cssHsl(scheme === 'light' ? '0 0% 24%' : '0 0% 82%'),
    active: cssHsl(scheme === 'light' ? '0 0% 30%' : '0 0% 75%'),
  };
}

function cssHsl(channel: string): string {
  return `hsl(${channel})`;
}
