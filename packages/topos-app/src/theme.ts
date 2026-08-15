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
export type Surface = Record<ThemeRole, string> & { readonly subtle: string };

/** 与 `tokens.css` 同一套 HSL 通道；antd 需要可解析色，不能写 `var(--*)`。 */
const CHANNEL: Record<ColorScheme, Record<ThemeRole, string>> = {
  light: {
    background: '0 0% 95%',
    foreground: '0 0% 12%',
    muted: '0 0% 90%',
    accent: '0 0% 12%',
    card: '0 0% 100%',
    border: '0 0% 92%',
    brand: '0 0% 12%',
  },
  dark: {
    background: '0 0% 8%',
    foreground: '0 0% 96%',
    muted: '0 0% 14%',
    accent: '0 0% 96%',
    card: '0 0% 11%',
    border: '0 0% 18%',
    brand: '0 0% 96%',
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
  };
}

function cssHsl(channel: string): string {
  return `hsl(${channel})`;
}
