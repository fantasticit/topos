import { THEME_ROLES, type ColorScheme, type Surface, type ThemeRole } from './theme.js';

export interface SkinColors {
  readonly accent: string;
  /**
   * **第二强调色，可选。**
   *
   * `accent` 与 `brand` 是两个独立的 role（内置材质给的是不同值），而用户主题此前
   * 两格填的是同一个颜色——两个 token 的位置，一个颜色可填。不给时照旧退回 `accent`，
   * 也就是今天的行为。
   */
  readonly accentAlt?: string | undefined;
  readonly secondary: string;
  readonly surface: string;
  readonly text: string;
}

/** 主题自带的字体栈。**各自可缺省**：只想换等宽字体的主题不必把正文字体也抄一遍。 */
export interface SkinFonts {
  readonly sans?: string | undefined;
  readonly mono?: string | undefined;
}

/**
 * 一份主题清单。
 *
 * 后四项（`fonts` / `typeScale` / `radius` / `tones`）**全都可选**，落法见
 * `theme-tokens.ts`：给了就写、没给就撤。它们与四个色值不是同一类东西——色值是
 * **派生**的（四个颜色算出八个通道），这四组是主题直接说了算的，而且可以整组不给。
 *
 * 类型这一侧刻意**不与 `@topos/plugin-app-theme` 共享**：界面跑在 webview 里，
 * 它与宿主之间只有一条 JSON-RPC，靠 `asSkin` 逐字段挑（`appearance-sync.ts`）。
 * 共享一个类型就得让界面包依赖一个 Node 包，而那条依赖 ESLint 明令禁止。
 */
export interface SkinManifest {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly origin: 'native' | 'builtin' | 'user';
  readonly appearance: ColorScheme;
  readonly hero: string | null;
  readonly colors: SkinColors;
  readonly fonts?: SkinFonts | undefined;
  /** 乘在用户那一档字号上的**倍率**，不是字号本身。 */
  readonly typeScale?: number | undefined;
  readonly radius?: Readonly<Record<string, number>> | undefined;
  readonly tones?: Readonly<Record<string, string>> | undefined;
}

function idFromHero(hero: string): string {
  let hash = 0;
  const span = Math.min(hero.length, 240);
  for (let i = 0; i < span; i += 1) {
    hash = (hash * 33 + (hero.codePointAt(i) ?? 0)) >>> 0;
  }
  return `user-${hash.toString(16)}`;
}

export function userSkinOf(
  hero: string,
  palette: { readonly appearance: ColorScheme; readonly colors: SkinColors },
  name = '我的主题',
): SkinManifest {
  return {
    schemaVersion: 1,
    id: idFromHero(hero),
    name,
    origin: 'user',
    appearance: palette.appearance,
    hero,
    colors: palette.colors,
  };
}

function nativeStyleOf(
  id: string,
  name: string,
  colors: SkinColors,
  appearance: ColorScheme = 'light',
): SkinManifest {
  return {
    schemaVersion: 1,
    id,
    name,
    origin: 'native',
    appearance,
    hero: null,
    colors,
  };
}

export const NATIVE_SKIN: SkinManifest = nativeStyleOf('native', '清晰', {
  accent: '#1B1B1F',
  secondary: '#6E6E78',
  surface: '#FFFFFF',
  text: '#1B1B1F',
});

export const NATIVE_STYLES: readonly SkinManifest[] = [
  NATIVE_SKIN,
  nativeStyleOf('native-paper', '纸张', {
    accent: '#3D2E1E',
    secondary: '#B8A48A',
    surface: '#F7F1E6',
    text: '#2C2418',
  }),
  nativeStyleOf('native-ink', '墨水', {
    accent: '#111827',
    secondary: '#6B7280',
    surface: '#F9FAFB',
    text: '#111827',
  }),
  nativeStyleOf('native-slate', '石墨', {
    accent: '#1E293B',
    secondary: '#64748B',
    surface: '#F1F5F9',
    text: '#0F172A',
  }),
];

export function nativeSkinOf(id: string): SkinManifest | undefined {
  return NATIVE_STYLES.find((style) => style.id === id);
}

export function nativeStyleKey(skin: SkinManifest): string {
  return skin.id === 'native' ? 'clear' : skin.id.replace(/^native-/, '');
}

const FALLBACK_ACCENT: readonly [number, number, number] = [36, 201, 215];
const HEX = /^#[0-9A-F]{6}$/i;

type Rgb = readonly [number, number, number];

export interface PixelBuffer {
  readonly data: ArrayLike<number>;
}

export function extractPalette(image: PixelBuffer): {
  readonly appearance: ColorScheme;
  readonly colors: SkinColors;
} {
  const ranked = rankHues(image);
  const accent = ranked[0]?.rgb ?? FALLBACK_ACCENT;
  const second =
    ranked.find((entry) => hueGap(entry.h, ranked[0]?.h ?? 0) > 50)?.rgb ??
    mixRgb(accent, [255, 255, 255], 0.35);
  const light = averageLuminance(image) > 128;
  return {
    appearance: light ? 'light' : 'dark',
    colors: {
      accent: hexOf(accent),
      secondary: hexOf(second),
      surface: hexOf(mixRgb(accent, light ? [252, 252, 255] : [12, 12, 18], light ? 0.92 : 0.86)),
      text: hexOf(mixRgb(accent, light ? [16, 24, 40] : [244, 246, 252], light ? 0.82 : 0.85)),
    },
  };
}

/**
 * 一个 `#RRGGBB` 转成 CSS 的 **HSL 通道串**（`240 100% 50%`）。
 *
 * 组件写的是 `hsl(var(--tone) / 0.14)` 那种带透明度的形式，因此这几个 token 存的
 * 必须是**通道**而不是完整颜色——把 `#0000FF` 原样塞进去得到 `hsl(#0000FF / 0.14)`，
 * 整条声明作废，而作废的现象是那块颜色回到继承值，不是报错。
 *
 * 与 `skinToChannels` 共用同一个转换（`rgbToChannel`）：两处各写一份的话，同一个
 * 十六进制在色板与色调两条路上会算出不同的 HSL，而没有任何东西会红。
 */
export function hexToChannel(hex: string): string {
  return rgbToChannel(parseHex(hex));
}

export function skinToChannels(
  colors: SkinColors,
  appearance: ColorScheme,
): Record<ThemeRole, string> & { readonly subtle: string } {
  const surface = parseHex(colors.surface);
  const accent = parseHex(colors.accent);
  const secondary = parseHex(colors.secondary);
  const text = parseHex(colors.text);
  const background = mixRgb(surface, [0, 0, 0], appearance === 'light' ? 0.06 : 0.22);
  /*
   * **`brand` 吃第二强调色**：主色给按钮与选中态，品牌色给 antd 的 `colorPrimary` /
   * `colorLink`（`antd-theme.ts`）。主题没给第二强调色时退回主色，与今天逐位相同。
   */
  const brand = colors.accentAlt === undefined ? accent : parseHex(colors.accentAlt);
  return {
    background: rgbToChannel(background),
    foreground: rgbToChannel(text),
    muted: rgbToChannel(mixRgb(surface, secondary, 0.16)),
    accent: rgbToChannel(accent),
    card: rgbToChannel(surface),
    /*
     * **分割线由表面色混文字色得到，不混主色。**
     *
     * 从前这里掺 32% 主色，于是一套主色是橙红的主题，界面上每一条分隔线都泛橙。
     * 压测 50 份外部主题：36 份的派生边框饱和度明显高于作者手定的那条线（饱和度差
     * 中位 +0.215），而 32 份的作者本来就把它定成近中性——**绝对多数真实主题作者
     * 不要彩色分割线，而那条公式让他们没得选**。这不是精度问题，是方向问题。
     *
     * 改成跟着明暗走而不跟着色相走，与下面 `fill` / `fillHover` 那条同源——那里的
     * 顾虑（「皮肤的主色是从图里提出来的，派生出来的浅色调可能是任意深浅」）在这一处
     * 同样成立，只是当初漏了。0.14 由压测定：派生值与作者手定的 `line` 的中位差从
     * 41.3 降到 13.8，落进「肉眼几乎分不出」那一档。
     */
    border: rgbToChannel(mixRgb(surface, text, 0.14)),
    brand: rgbToChannel(brand),
    subtle: rgbToChannel(mixRgb(surface, text, 0.62)),
  };
}

export function surfaceFromSkin(colors: SkinColors, appearance: ColorScheme): Surface {
  const channels = skinToChannels(colors, appearance);
  const roles = Object.fromEntries(
    THEME_ROLES.map((role) => [role, `hsl(${channels[role]})`]),
  ) as Record<ThemeRole, string>;
  return {
    ...roles,
    subtle: `hsl(${channels.subtle})`,
    /*
     * 弱底由**表面色混文字色**得到，而不是让组件库从主色派生：皮肤的主色是从图里
     * 提出来的，派生出来的"浅色调"可能是任意深浅——选中项因此可能变成深底配深字。
     */
    fill: `hsl(${rgbToChannel(mixRgb(parseHex(colors.surface), parseHex(colors.text), 0.08))})`,
    fillHover: `hsl(${rgbToChannel(mixRgb(parseHex(colors.surface), parseHex(colors.text), 0.14))})`,
  };
}

function rankHues(image: PixelBuffer): readonly { rgb: Rgb; h: number; w: number }[] {
  const buckets = new Map<number, { w: number; r: number; g: number; b: number; h: number }>();
  const px = image.data;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] ?? 0;
    const g = px[i + 1] ?? 0;
    const b = px[i + 2] ?? 0;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const sat = max === 0 ? 0 : (max - min) / max;
    if (sat < 0.18 || lum < 24 || lum > 245) {
      continue;
    }
    const delta = max - min || 1;
    const hue = hueTurns(r, g, b, max, delta);
    const bucket = (Math.round(hue) % 6) * 2 + (sat > 0.55 ? 1 : 0);
    const entry = buckets.get(bucket) ?? { w: 0, r: 0, g: 0, b: 0, h: hue * 60 };
    const weight = sat * sat;
    entry.w += weight;
    entry.r += r * weight;
    entry.g += g * weight;
    entry.b += b * weight;
    buckets.set(bucket, entry);
  }
  return [...buckets.values()]
    .sort((left, right) => right.w - left.w)
    .map((entry) => ({
      rgb: [entry.r / entry.w, entry.g / entry.w, entry.b / entry.w] as Rgb,
      h: entry.h,
      w: entry.w,
    }));
}

function averageLuminance(image: PixelBuffer): number {
  const px = image.data;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < px.length; i += 4) {
    sum += 0.2126 * (px[i] ?? 0) + 0.7152 * (px[i + 1] ?? 0) + 0.0722 * (px[i + 2] ?? 0);
    count += 1;
  }
  return count === 0 ? 128 : sum / count;
}

function hueGap(left: number, right: number): number {
  const delta = Math.abs(left - right) % 360;
  return Math.min(delta, 360 - delta);
}

function mixRgb(left: Rgb, right: Rgb, amount: number): Rgb {
  return [
    left[0] + (right[0] - left[0]) * amount,
    left[1] + (right[1] - left[1]) * amount,
    left[2] + (right[2] - left[2]) * amount,
  ];
}

function hexOf(rgb: Rgb): string {
  return `#${rgb
    .map((value) =>
      Math.max(0, Math.min(255, Math.round(value)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase()}`;
}

function parseHex(hex: string): Rgb {
  if (!HEX.test(hex)) {
    throw new Error(`invalid hex ${hex}`);
  }
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function rgbToChannel(rgb: Rgb): string {
  const red = rgb[0] / 255;
  const green = rgb[1] / 255;
  const blue = rgb[2] / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const light = (max + min) / 2;
  if (max === min) {
    return `0 0% ${Math.round(light * 100)}%`;
  }
  const delta = max - min;
  const sat = light > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  const hue = hueTurns(red, green, blue, max, delta);
  return `${Math.round((hue / 6) * 360)} ${Math.round(sat * 100)}% ${Math.round(light * 100)}%`;
}

function hueTurns(r: number, g: number, b: number, max: number, delta: number): number {
  if (max === r) {
    return (g - b) / delta + (g < b ? 6 : 0);
  }
  if (max === g) {
    return (b - r) / delta + 2;
  }
  return (r - g) / delta + 4;
}
