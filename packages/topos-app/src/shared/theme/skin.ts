import { THEME_ROLES, type ColorScheme, type Surface, type ThemeRole } from './theme.js';

export interface SkinColors {
  readonly accent: string;
  /**
   * **第二强调色，可选。**
   *
   * `accent` 与 `brand` 是两个独立的 role，**但那个位置从来没被填过第二个值**——
   * 内置材质与用户主题两格填的都是同一个颜色。（这里一度写成「内置材质给的是不同值」，
   * 那是把「亮档 vs 暗档」读成了「accent vs brand」；两档内部两者一直相等。）
   * 不给时照旧退回 `accent`，也就是今天的行为。
   */
  readonly accentAlt?: string | undefined;
  readonly secondary: string;
  readonly surface: string;
  readonly text: string;
}

/**
 * 壁纸构图：主体在图上的哪一点，要不要把那一点让开侧栏。
 *
 * **它是 `hero` 的邻居而不是它的子字段**——`hero` 在这一侧是一段 data URL，
 * 一个字符串挂不下三个数。落到屏幕上是根元素的 `background-position`
 * （`appearance.ts` 写属性、`tokens.css` 写式子），不是 `object-position`：
 * 壁纸不是一个 `<img>`。
 *
 * 两个轴各自可缺省，缺的那个按正中算——也就是今天那条写死的 `center`。
 *
 * **后三格不是构图而是叠加**（压在壁纸上的遮罩、工作区面板那层薄纱）。住在同一张表上
 * 是因为它们与焦点同一个量纲：**都是这张图自己的合成参数**。用户原话「不同的图片要
 * 不同颜色的 mask 和不透明度」——换一张壁纸该跟着换一套，做成一格全局设置的话，
 * 上一张调好的那一套没有任何地方记着。落法与缺省见 `wallpaper-overlay.ts`。
 */
export interface SkinComposition {
  readonly focusX?: number | undefined;
  readonly focusY?: number | undefined;
  readonly safeArea?: 'none' | 'left' | undefined;
  readonly maskColor?: string | undefined;
  readonly maskOpacity?: number | undefined;
  readonly panelOpacity?: number | undefined;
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
  readonly heroComposition?: SkinComposition | undefined;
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
/** 面板色**只此一个通道**收得下透明度，末两位是 alpha（判定在 `@topos/plugin-app-theme`）。 */
const HEX_ALPHA = /^#[0-9A-F]{8}$/i;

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

/**
 * **`hexToChannel` 收不收这一个写法**——想在它抛之前先问一句的调用方用这个。
 *
 * 与 `parseHex` 共用同一条 `HEX`，不在别处重抄：判据写成两份的话，某天放宽了一侧，
 * 另一侧就会在「问过说行」之后照样抛，而没有任何东西会红。
 */
export function isChannelHex(value: string): boolean {
  return HEX.test(value);
}

/**
 * **`skinToChannels` 收不收这一个面板色写法。**
 *
 * 面板色比其余三个宽一档：`parseSurface` 六位之外还收八位（末两位是 alpha）。这里
 * 复述的是它那两个分支，用的是同两条常量——照它的实际判据走，不另立一条。
 */
export function isSurfaceHex(value: string): boolean {
  return HEX_ALPHA.test(value) || HEX.test(value);
}

/**
 * **半透明面板在这条路上怎么表达。**
 *
 * 这几个 token 存的是 HSL **通道**而不是完整颜色，因为组件写的是
 * `hsl(var(--card) / 0.14)` 那种形式。面板色收得下 alpha 之后，有两种落法：
 *
 *  1. 继续输出三通道、另开一个 `--card-alpha`——那么全仓每一处 `hsl(var(--card))` 都不会
 *     变透，要逐个改成 `hsl(var(--card) / var(--card-alpha))`，而它们里绝大多数**不是**
 *     面板（终端底、芯片、骨架屏……），改完之前这个通道一个像素都不影响界面；
 *  2. **通道串自己带上 alpha**（选的这条）——全仓一处不改就都跟着透了。
 *
 * 代价是 `hsl(var(--card) / 0.9)` 会变成 `hsl(H S% L% / A / 0.9)`，**整条声明作废**，
 * 而作废的现象是那块颜色回到继承值、不是报错。全仓这样的写法只有 3 处（两处在
 * `ui-material.css`、一处在 `layout.module.css`），已经换成 `color-mix`——那个写法与
 * 面板自己的 alpha 叠得起来，而且再加新的消费点时不会重新踩上。
 *
 * **只有 `card` 带 alpha。** 兜底那一层必须是实色：它正是对比度门槛合成到的底色，
 * 也是壁纸之下最后一层。分割线同理——1px 的发丝线再透一次就没了。
 */
export function skinToChannels(
  colors: SkinColors,
  appearance: ColorScheme,
): Record<ThemeRole, string> & { readonly subtle: string } {
  const [panel, alpha] = parseSurface(colors.surface);
  const accent = parseHex(colors.accent);
  const secondary = parseHex(colors.secondary);
  const text = parseHex(colors.text);
  const background = mixRgb(panel, [0, 0, 0], appearance === 'light' ? 0.06 : 0.22);
  /*
   * 派生通道吃的是**合成之后那层底**：半透明面板上的一条分割线，眼睛看到的是它压在
   * 合成底色上的样子，按面板原色派生会得到一条与周围对不上的线。alpha 满格时这一步
   * 是恒等的，于是今天每一份不透明主题的八个通道逐位不变。
   */
  const surface = alpha >= 1 ? panel : overRgb(panel, background, alpha);
  /*
   * **`brand` 吃第二强调色**，而 `brand` 正是 antd 的 `colorPrimary` / `colorLink` 与主按钮
   * 实际用的那个（`antd-theme.ts`）。
   *
   * **所以「主色给按钮与选中态」是错的**，这里原先就是这么写的：给了第二强调色之后，
   * 按钮与链接用的是**它**，而 `accent` 在界面上几乎没有落点了（一条 `inset 2px` 描边，外加
   * automation 插件面上一处边框色）。
   *
   * **选中态两个都不沾边**，而且它不止一路。按落点记，别按组件类别记：
   *
   *  - **本仓自己画的行** → `--active-bg`。注意它**两档取值不同**：亮档是
   *    `foreground` 11% 叠加，暗档是**硬编码的白** 14%，不吃 `foreground`
   *    （`tokens.css` 里那两条）。所以自定义主题的正文色影响不了暗档的选中底。
   *  - **antd 的 `controlItemBgActive` / `optionSelectedBg` / `colorPrimaryBg`** → `fill`。
   *  - **antd 的 `Menu` 与 `Segmented` 的 `itemSelectedBg`** → `muted`（沾的是 `secondary`）。
   *
   * **这里不写「共几处」**：那种数字注定过期，而且这一条已经因此错过两次——两次都是
   * 只数了 `topos-app`、漏掉同样吃这份 `tokens.css` 的插件面。要数就当场
   * `grep -rn "var(--active-bg)"`。
   *
   * 主题没给第二强调色时退回主色，与今天逐位相同。
   */
  const brand = colors.accentAlt === undefined ? accent : parseHex(colors.accentAlt);
  return {
    background: rgbToChannel(background),
    foreground: rgbToChannel(text),
    muted: rgbToChannel(mixRgb(surface, secondary, 0.16)),
    accent: rgbToChannel(accent),
    card: alphaChannel(rgbToChannel(panel), alpha),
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
  const [panel, alpha] = parseSurface(colors.surface);
  const background = mixRgb(panel, [0, 0, 0], appearance === 'light' ? 0.06 : 0.22);
  const surface = alpha >= 1 ? panel : overRgb(panel, background, alpha);
  const text = parseHex(colors.text);
  return {
    ...roles,
    subtle: `hsl(${channels.subtle})`,
    /*
     * 弱底由**表面色混文字色**得到，而不是让组件库从主色派生：皮肤的主色是从图里
     * 提出来的，派生出来的"浅色调"可能是任意深浅——选中项因此可能变成深底配深字。
     *
     * 混的是**合成之后那层底**而不是面板原色，理由同 `skinToChannels`：弱底是压在
     * 面板上的一块实底，它要与眼睛看到的面板对得上。
     */
    fill: `hsl(${rgbToChannel(mixRgb(surface, text, 0.08))})`,
    fillHover: `hsl(${rgbToChannel(mixRgb(surface, text, 0.14))})`,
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

/**
 * 面板色。**六位与八位都收**，八位的末两位是 alpha——判定在
 * `@topos/plugin-app-theme` 那一侧，本函数只负责读得出来。
 */
function parseSurface(hex: string): readonly [Rgb, number] {
  if (HEX_ALPHA.test(hex)) {
    const value = Number.parseInt(hex.slice(1, 7), 16);
    const rgb: Rgb = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
    return [rgb, Number.parseInt(hex.slice(7), 16) / 255];
  }
  return [parseHex(hex), 1];
}

/** 把半透明色合成到兜底色上。**alpha 满格时逐字节等于前景色本身**。 */
function overRgb(front: Rgb, back: Rgb, alpha: number): Rgb {
  return [
    front[0] * alpha + back[0] * (1 - alpha),
    front[1] * alpha + back[1] * (1 - alpha),
    front[2] * alpha + back[2] * (1 - alpha),
  ];
}

/**
 * 给一条通道串挂上透明度。**满格时一个字符都不加**——不透明主题写出来的那八条
 * 自定义属性要与改动之前逐字节相同，`hsl(var(--card) / 0.14)` 那类写法才不会变形。
 *
 * 三位小数：`#…D1` 的 alpha 是 209/255 = 0.8196…，原样写进 CSS 是一串噪音，
 * 而这道精度远细于任何肉眼能分辨的透明度差。
 */
function alphaChannel(channel: string, alpha: number): string {
  return alpha >= 1 ? channel : `${channel} / ${String(Number(alpha.toFixed(3)))}`;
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
