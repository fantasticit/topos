import { PALETTE } from './palette.generated.js';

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
  readonly actionForeground?: string;
  readonly designRoles?: DesignRoles;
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

/** 与 `tokens.css` 同一套 HSL 通道；antd 需要可解析色，不能写 `var(--*)`。 */
const CHANNEL = PALETTE.semantic;

export type DesignRoles = Record<keyof typeof PALETTE.roles, string>;
export function designRolesOf(scheme: ColorScheme): DesignRoles {
  return Object.fromEntries(
    Object.entries(PALETTE.roles).map(([name, pair]) => [name, pair[scheme]]),
  ) as DesignRoles;
}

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
  const channel = Object.fromEntries(
    Object.entries(CHANNEL).map(([name, pair]) => [name, pair[scheme]]),
  ) as Record<keyof typeof CHANNEL, string>;
  return {
    background: cssHsl(channel.background),
    foreground: cssHsl(channel.foreground),
    muted: cssHsl(channel.muted),
    accent: cssHsl(channel.accent),
    card: cssHsl(channel.card),
    solidCard: cssHsl(channel.card),
    border: cssHsl(channel.border),
    brand: cssHsl(channel.brand),
    subtle: cssHsl(channel.subtle),
    actionInk: actionInkOf(scheme),
    actionForeground: PALETTE.roles['action-foreground'][scheme],
    designRoles: designRolesOf(scheme),
    fill: PALETTE.roles['active-bg'][scheme],
    fillHover: PALETTE.roles['hover-bg'][scheme],
  };
}

export function actionInkOf(scheme: ColorScheme): ActionInk {
  return {
    fill: cssHsl(CHANNEL.accent[scheme]),
    hover: PALETTE.roles['action-hover'][scheme],
    active: PALETTE.roles['action-active'][scheme],
  };
}

function cssHsl(channel: string): string {
  return `hsl(${channel})`;
}
