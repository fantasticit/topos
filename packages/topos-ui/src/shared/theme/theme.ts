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
  light: { fill: '88 25% 88%', fillHover: '90 22% 91%' },
  dark: { fill: '116 13% 23%', fillHover: '125 12% 21%' },
};

/** 与 `tokens.css` 同一套 HSL 通道；antd 需要可解析色，不能写 `var(--*)`。 */
const CHANNEL: Record<ColorScheme, Record<Exclude<ThemeRole, 'brand'>, string>> = {
  light: {
    background: '75 22% 96%',
    foreground: '143 11% 14%',
    muted: '86 21% 94%',
    accent: '144 23% 23%',
    card: '0 0% 100%',
    border: '90 18% 85%',
  },
  dark: {
    background: '140 12% 10%',
    foreground: '90 16% 90%',
    muted: '126 11% 17%',
    accent: '86 29% 75%',
    card: '120 11% 14%',
    border: '120 10% 24%',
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
    subtle: cssHsl(scheme === 'light' ? '100 11% 32%' : '96 12% 69%'),
    actionInk: actionInkOf(scheme),
    fill: cssHsl(FILL[scheme].fill),
    fillHover: cssHsl(FILL[scheme].fillHover),
  };
}

export function actionInkOf(scheme: ColorScheme): ActionInk {
  return {
    fill: cssHsl(CHANNEL[scheme].accent),
    hover: cssHsl(scheme === 'light' ? '144 23% 28%' : '86 29% 70%'),
    active: cssHsl(scheme === 'light' ? '144 23% 33%' : '86 29% 65%'),
  };
}

function cssHsl(channel: string): string {
  return `hsl(${channel})`;
}
