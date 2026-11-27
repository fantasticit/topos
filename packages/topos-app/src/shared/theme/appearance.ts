import { installBrandFonts } from './brand-fonts.js';
import {
  type BackgroundCompositionInput,
  applyBackgroundComposition,
} from './background-composition.js';
import { backgroundContributionOf } from './background-contribution.js';
import { type Appearance } from '@/shared/theme/appearance-types.js';
import {
  NATIVE_SKIN,
  isIllustratedSkin,
  SKIN_ALIAS_KEYS,
  hexToChannel,
  nativeStyleKey,
  skinToChannels,
  usesDefaultPalette,
  surfaceFromSkin,
  type SkinComposition,
} from './skin.js';
import { applyThemeTokens } from './theme-tokens.js';
import { THEME_ROLES, designRolesOf, type ColorScheme } from './theme.js';
import { applyOverlay } from './wallpaper-overlay.js';
import type { SchemePreference } from './scheme-preference.js';

/**
 * 内置等宽字体栈。**必须与 `tokens.css` 的 `--font-mono` 逐字相同**——
 * 判「用户挑过没有」用的就是"它还等不等于这一串"，与正文字体那条同一个套路
 *（`theme-tokens.ts` 的 `DEFAULT_SANS`），有用例钉着两者一致。
 */
export const DEFAULT_MONO = "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, monospace";

export const DEFAULT_APPEARANCE: Appearance = {
  reduceTransparency: false,
  font: 'ui-sans-serif, system-ui, sans-serif',
  typeSize: 14,
  skin: NATIVE_SKIN,
  monoFont: DEFAULT_MONO,
  codeSize: 13,
  motion: 'system',
  fontSmoothing: true,
};

/** 代码字号的上下限。比界面字号窄——代码再小就不是"紧凑"而是读不了。 */
const CODE_SIZE_MIN = 10;
const CODE_SIZE_MAX = 20;
export const CODE_SIZE_STEPS = [11, 12, 13, 14, 15, 16] as const;

export function snapCodeSize(value: number): number {
  const clamped = Number.isNaN(value)
    ? DEFAULT_APPEARANCE.codeSize
    : Math.min(CODE_SIZE_MAX, Math.max(CODE_SIZE_MIN, Math.round(value)));
  return CODE_SIZE_STEPS.reduce((best, step) =>
    Math.abs(step - clamped) < Math.abs(best - clamped) ? step : best,
  );
}

const SIZE_MIN = 10;
const SIZE_MAX = 32;
const appliedAliases = new WeakMap<HTMLElement, readonly string[]>();

function clearAliases(root: HTMLElement): void {
  for (const key of appliedAliases.get(root) ?? []) {
    root.style.removeProperty(`--${key}`);
  }
  appliedAliases.delete(root);
}

function applyAliases(root: HTMLElement, appearance: Appearance, scheme: ColorScheme): void {
  const names: string[] = [];
  for (const key of SKIN_ALIAS_KEYS) {
    const value = appearance.skin.aliases?.[key]?.[scheme];
    if (value !== undefined) {
      root.style.setProperty(`--${key}`, hexToChannel(value));
      names.push(key);
    }
  }
  appliedAliases.set(root, names);
}

export const TYPE_SIZE_STEPS = [12, 14, 15, 16, 17, 18, 20, 22] as const;

export function clampTypeSize(value: number): number {
  if (Number.isNaN(value)) {
    return DEFAULT_APPEARANCE.typeSize;
  }
  return Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(value)));
}

export function snapTypeSize(value: number): number {
  const clamped = clampTypeSize(value);
  return TYPE_SIZE_STEPS.reduce((best, step) =>
    Math.abs(step - clamped) < Math.abs(best - clamped) ? step : best,
  );
}

export function applyAppearance(
  root: HTMLElement,
  appearance: Appearance,
  scheme: ColorScheme = appearance.skin.appearance,
  preference: SchemePreference = scheme,
): void {
  installBrandFonts();
  clearAliases(root);
  if (isIllustratedSkin(appearance.skin)) {
    root.dataset.controlStyle = 'illustrated';
  } else {
    delete root.dataset.controlStyle;
  }
  root.dataset.scheme = scheme;
  root.dataset.theme = scheme;
  root.dataset.themeSource = preference;
  root.style.colorScheme = scheme;
  if (appearance.reduceTransparency === true) {
    root.dataset.reducedTransparency = '';
  } else {
    delete root.dataset.reducedTransparency;
  }
  root.dataset.font = appearance.font;
  root.dataset.size = String(appearance.typeSize);
  root.dataset.skin = appearance.skin.id;
  /*
   * 这三格**只落在根元素的 data 上**，样式那一侧按属性选择器接住
   *（`tokens.css` 的「用户偏好」一节）。不走内联自定义属性是因为它们要么是开关、
   * 要么要在 `@media` 里与系统设置合并——两者都不是一个值能表达的。
   */
  root.dataset.motion = appearance.motion;
  root.dataset.fontSmoothing = appearance.fontSmoothing ? 'on' : 'off';
  root.style.setProperty('--code-size', `${String(snapCodeSize(appearance.codeSize))}px`);
  /*
   * **字体、字号、圆角、语义色调走同一处**（`theme-tokens.ts`）。
   *
   * `--font` 与 `--type-size` 从前就在这两行里写死成「用户那一档」，而主题碰不到
   * 它们；等宽字体更是压根没有 token，23 处分散写死在 13 个 CSS 文件里。合到一处
   * 之后，「用户那一格」与「主题给的默认」之间的优先级只有一份实现，而**「主题没给
   * 就把上一套写下的撤掉」**这条也只有一份——只写不撤的话，换回内置样式之后
   * `tokens.css` 里那些缺省永远轮不到生效（内联样式压过一切）。
   */
  applyThemeTokens(root, appearance.skin, appearance);
  const contribution = backgroundContributionOf(root);
  const compositionInput: BackgroundCompositionInput = {
    scheme,
    visibility: appearance.skin.hero ? 100 : 0,
    panelOpacity: appearance.skin.heroComposition?.panelOpacity ?? 0.52,
    ...contribution,
    reduceTransparency:
      appearance.reduceTransparency === true ||
      mediaMatches('(prefers-reduced-transparency: reduce)'),
    reduceMotion:
      appearance.motion === 'reduce' || mediaMatches('(prefers-reduced-motion: reduce)'),
    platform: root.dataset.platform === 'macos' ? 'macos' : 'browser',
  };
  const composition = applyBackgroundComposition(root, compositionInput);
  if (contribution !== undefined) {
    root.dataset.bgImage = composition.visibility > 0 ? 'on' : 'off';
    root.dataset.bgMask = 'off';
    root.style.removeProperty('background-image');
    clearHeroComposition(root);
    clearOverlay(root);
    // 旧皮肤清理会撤掉面板浓度，媒体贡献在清理之后投影。
    applyBackgroundComposition(root, compositionInput);
    delete root.dataset.nativeStyle;
    applySkinChannels(root, appearance, scheme);
    applyAliases(root, appearance, scheme);
    return;
  }
  const hero = appearance.skin.hero;
  if (appearance.skin.origin === 'native' || hero === null || hero === '') {
    root.dataset.bgImage = 'off';
    root.dataset.bgMask = 'off';
    root.style.removeProperty('background-image');
    clearHeroComposition(root);
    clearOverlay(root);
    if (isIllustratedSkin(appearance.skin)) {
      delete root.dataset.nativeStyle;
      clearChannels(root);
      return;
    }
    if (appearance.skin.origin !== 'native' || appearance.skin.id !== NATIVE_SKIN.id) {
      if (appearance.skin.origin === 'native') {
        root.dataset.nativeStyle = nativeStyleKey(appearance.skin);
      } else {
        delete root.dataset.nativeStyle;
      }
      applySkinChannels(root, appearance, scheme);
      applyAliases(root, appearance, scheme);
      return;
    }
    delete root.dataset.nativeStyle;
    clearChannels(root);
    applyAliases(root, appearance, scheme);
    return;
  }
  delete root.dataset.nativeStyle;
  root.dataset.bgImage = 'on';
  root.dataset.bgMask = 'on';
  /*
   * **图直接设成 `background-image`，不经 CSS 自定义属性。**
   *
   * Chromium 对自定义属性的值有一条 2 MiB 硬上限（实测 Chrome 151：临界值
   * 2,097,152 字节整），超过之后**整条声明被丢掉**——`setProperty` 静默无效，
   * 而普通属性同样长度照收。壁纸是几 MB 的 data URL，正好压在这条线上。
   *
   * 不修的话它长这样（用户实测）：Windows 上设完主题，`data-bg-image=on` 在、
   * 色板也写上了、**就是没有背景图**，一个错都不报。平台差异来自渲染引擎——
   * Windows 的 Tauri 用 WebView2（Chromium，有上限），macOS 用 WKWebView
   * （WebKit，没有）；而换一张小图两边都好，所以它只挑大图。
   */
  root.style.setProperty('background-image', `url(${JSON.stringify(hero)})`);
  writeHeroComposition(root, appearance.skin.heroComposition);
  applyOverlay(
    root,
    appearance.skin.appearance === scheme ? appearance.skin.heroComposition : undefined,
    scheme,
  );
  applySkinChannels(root, appearance, scheme);
  applyAliases(root, appearance, scheme);
}

/**
 * 焦点缺省落在正中——与 `tokens.css` 里那条写死的 `background-position: center`
 * 同一个点。只给了一个轴的主题，另一个轴按它补上。
 */
const HERO_FOCUS_CENTER = 0.5;

/**
 * 把构图写到根节点上。**位置走自定义属性，图不走**：位置是一个几十字节的百分比串，
 * 离 Chromium 那条 2 MiB 硬上限差着六个数量级（图为什么不能走，见上面那段）。
 *
 * **两个轴总是一起写**：只写一格的话，另一格那条 `calc(var(--hero-focus-y) * 100%)`
 * 引用不到值，整条 `background-position` 当场作废而 CSS 不报错——现象是壁纸跳回左上角。
 */
function writeHeroComposition(root: HTMLElement, composition: SkinComposition | undefined): void {
  if (composition === undefined) {
    clearHeroComposition(root);
    return;
  }
  root.dataset.heroFocus = 'on';
  root.style.setProperty('--hero-focus-x', String(composition.focusX ?? HERO_FOCUS_CENTER));
  root.style.setProperty('--hero-focus-y', String(composition.focusY ?? HERO_FOCUS_CENTER));
  if (composition.safeArea === 'left') {
    root.dataset.heroSafeArea = 'left';
    return;
  }
  delete root.dataset.heroSafeArea;
}

/**
 * **给了就写、没给就撤。** 本仓在这条上栽过：内联样式压过一切，上一套主题留下的那
 * 几格会让样式表里的缺省永远轮不到生效，而没有任何一处报错。
 */
function clearHeroComposition(root: HTMLElement): void {
  delete root.dataset.heroFocus;
  delete root.dataset.heroSafeArea;
  root.style.removeProperty('--hero-focus-x');
  root.style.removeProperty('--hero-focus-y');
}

/**
 * 壁纸叠加那两格。**缺省落哪一档由传进来的明暗说了算，不是皮肤自己那一格**：
 * 用户可以在一套浅色皮肤上开深色，按皮肤算的话他会拿到一层白遮罩压在一屏暗色上。
 *
 * 写与撤由 `wallpaper-overlay.ts` 那一份负责——「外观 → 壁纸叠加」里拖动期间那条
 * 预览路用的是同一个函数，两份的话拖出来的那一档与松手落下去的那一档会对不上。
 */
function clearOverlay(root: HTMLElement): void {
  applyOverlay(root, undefined, 'light');
}

/** 媒体贡献只决定合成，不能把默认或另一配色的固定皮肤色写回正文。 */
function applySkinChannels(root: HTMLElement, appearance: Appearance, scheme: ColorScheme): void {
  if (usesDefaultPalette(appearance.skin, scheme) || isIllustratedSkin(appearance.skin)) {
    clearChannels(root);
    return;
  }
  writeChannels(root, appearance.skin.colors, scheme);
}

function writeChannels(
  root: HTMLElement,
  colors: Appearance['skin']['colors'],
  scheme: ColorScheme,
): void {
  const channels = skinToChannels(colors, scheme);
  const surface = surfaceFromSkin(colors, scheme);
  const roles = surface.designRoles;
  for (const [name, value] of Object.entries(roles ?? {})) {
    root.style.setProperty(`--${name}`, value);
  }
  root.style.setProperty('--surface-solid', surface.solidCard ?? `hsl(${channels.background})`);
  for (const role of THEME_ROLES) {
    root.style.setProperty(`--${role}`, channels[role]);
  }
  root.style.setProperty('--subtle', channels.subtle);
}

function clearChannels(root: HTMLElement): void {
  root.style.removeProperty('--surface-solid');
  for (const name of Object.keys(designRolesOf('light'))) {
    root.style.removeProperty(`--${name}`);
  }
  for (const role of THEME_ROLES) {
    root.style.removeProperty(`--${role}`);
  }
  root.style.removeProperty('--subtle');
}

function mediaMatches(query: string): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
}
