import './design-language.css';
import { theme, type ThemeConfig } from 'antd';

import { surfaceOf, designRolesOf, type ColorScheme, type Surface } from './theme.js';

export function antdTheme(
  scheme: ColorScheme,
  typeSize = 14,
  wallpaper = false,
  surface: Surface = surfaceOf(scheme),
): ThemeConfig {
  const dark = scheme === 'dark';
  const layoutBg = wallpaper ? 'transparent' : surface.background;
  const baseRoles = surface.designRoles ?? designRolesOf(scheme);
  const style =
    typeof document === 'undefined' || document.documentElement.dataset['scheme'] !== scheme
      ? undefined
      : getComputedStyle(document.documentElement);
  const resolved = (name: string, fallback: string) =>
    style?.getPropertyValue(name).trim() || fallback;
  const roles = {
    ...baseRoles,
    'text-primary': resolved('--text-primary', baseRoles['text-primary']),
    'text-secondary': resolved('--text-secondary', baseRoles['text-secondary']),
    'text-tertiary': resolved('--text-tertiary', baseRoles['text-tertiary']),
    'hover-bg': resolved('--surface-row-hover', baseRoles['hover-bg']),
    'active-bg': resolved('--surface-row-selected', baseRoles['active-bg']),
    'segmented-track': resolved('--surface-control', baseRoles['segmented-track']),
    'segmented-selected-bg': resolved('--surface-row-selected', baseRoles['segmented-selected-bg']),
    'segmented-hover-bg': resolved('--surface-row-hover', baseRoles['segmented-hover-bg']),
  };
  const wallpaperText = wallpaper
    ? style?.getPropertyValue('--wallpaper-readable-secondary').trim()
    : '';
  const containers = {
    overlay:
      style?.getPropertyValue('--surface-overlay').trim() || surface.solidCard || surface.card,
    input: resolved('--surface-control', surface.solidCard ?? surface.card),
    card: resolved('--surface-card', surface.card),
  };
  return {
    algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorBgBase: surface.card,
      colorTextBase: surface.foreground,
      colorBgLayout: layoutBg,
      colorBgContainer: containers.card,
      colorBgElevated: containers.overlay,
      colorText: roles['text-primary'],
      colorTextSecondary: wallpaperText || surface.subtle,
      colorTextTertiary: roles['text-tertiary'],
      colorTextDisabled: roles['text-disabled'],
      colorTextPlaceholder: roles['text-tertiary'],
      colorBorder: resolved('--surface-border', surface.border),
      colorBorderSecondary: surface.border,
      colorFillSecondary: surface.muted,
      /*
       * 选中项弱底独立于主色，保证内置配色和任意自定义皮肤都不会把选中行
       * 派生成与文字对比不足的颜色。
       */
      colorPrimaryBg: surface.fill,
      colorPrimaryBgHover: surface.fillHover,
      controlItemBgActive: roles['active-bg'],
      controlItemBgActiveHover: roles['hover-bg'],
      controlItemBgHover: roles['hover-bg'],
      // 链接与选择控件保留皮肤的品牌强调色。
      colorPrimary: surface.brand,
      colorLink: surface.brand,
      colorLinkHover: surface.brand,
      colorLinkActive: surface.brand,
      controlOutlineWidth: 2,
      controlOutline: 'hsl(var(--tone-blue) / 0.35)',
      /*
       * **圆角与投影在这一处定，不在各 module.css 里各写一遍。**
       *
       * 界面里绝大多数面板是 antd 组件（Modal / Dropdown / Select / Popover / Card），
       * 它们的圆角此前全是 antd 缺省的 8px，而自绘的浮层写着 12–14px——同一屏上两种
       * 圆角语言，看起来像两个产品拼起来的。三档与 `tokens.css` 的 `--radius-*` 对齐。
       */
      borderRadius: 8,
      borderRadiusLG: 12,
      borderRadiusSM: 8,
      /*
       * **控件高度五档**，与 `tokens.css` 的 `--control-h-*` 同源：
       * HIG 的 Mini / Small / Medium / Large / X-Large。antd 只认三档，
       * 另外两档由 `ui-material.css` 按 `data-size` 补。
       */
      controlHeightSM: 28,
      controlHeight: 32,
      colorBgMask: dark ? 'rgb(0 0 0 / 0.4)' : 'rgb(0 0 0 / 0.32)',
      controlHeightLG: 40,
      /*
       * 浮层的投影。暗色下要更狠：黑底上的黑影等于没有投影，而没有投影的浮层会和
       * 底下的内容糊成一片（`boxShadowSecondary` 是 Modal / Drawer 那一档用的）。
       */
      boxShadow: dark ? '0 4px 16px rgba(0, 0, 0, 0.5)' : '0 4px 16px rgba(0, 0, 0, 0.15)',
      boxShadowSecondary: dark
        ? '0 22px 54px rgba(0, 0, 0, 0.62), 0 6px 16px rgba(0, 0, 0, 0.4)'
        : '0 18px 48px rgba(0, 0, 0, 0.14), 0 4px 12px rgba(0, 0, 0, 0.06)',
      fontFamily: 'var(--font), ui-sans-serif, system-ui, sans-serif',
      fontSize: typeSize,
      motionDurationFast: '0.16s',
      motionDurationMid: '0.22s',
      motionDurationSlow: '0.22s',
      motionEaseOut: 'cubic-bezier(0.16, 1, 0.3, 1)',
      motionEaseInOut: 'cubic-bezier(0.4, 0, 1, 1)',
    },
    components: componentTokens(
      { ...surface, designRoles: roles, fill: roles['active-bg'], fillHover: roles['hover-bg'] },
      layoutBg,
      typeSize,
      containers,
    ),
  };
}

/**
 * 逐组件的覆盖。**从 `antdTheme` 里分出来**：那个函数已经到了行数上限，而这一块本来
 * 就是另一件事——上面那份是"整套皮肤的通道"，这一份是"哪个组件要偏离缺省"。
 */
function componentTokens(
  surface: Surface,
  layoutBg: string,
  typeSize: number,
  containers: { overlay: string; input: string; card: string },
): NonNullable<ThemeConfig['components']> {
  const onBrand = primaryTextOn(surface.brand);
  return {
    Layout: {
      siderBg: layoutBg,
      // 页面底由共同祖先绘制，嵌套布局不再铺一块整面卡片色。
      bodyBg: 'transparent',
      headerBg: 'transparent',
    },
    Menu: {
      itemHeight: 32,
      fontSize: typeSize,
      itemBg: 'transparent',
      itemSelectedBg: surface.designRoles?.['sidebar-active-bg'] ?? surface.fill,
      itemSelectedColor: surface.foreground,
    },
    Button: buttonTokens({ ...surface, solidCard: containers.input }, typeSize),
    Tabs: tabsTokens(surface),
    Checkbox: {
      colorWhite: onBrand,
    },
    Radio: {
      colorWhite: onBrand,
      buttonSolidCheckedColor: onBrand,
    },
    Select: {
      colorBgContainer: containers.input,
      borderRadius: 8,
      borderRadiusLG: 12,
      optionHeight: 32,
      optionFontSize: 14,
      optionPadding: '6px 8px',
      optionSelectedBg: surface.fill,
      optionSelectedColor: surface.foreground,
      optionActiveBg: surface.fillHover,
      colorBgElevated: containers.overlay,
      activeBorderColor: surface.border,
      hoverBorderColor: surface.border,
      activeOutlineColor: 'transparent',
    },
    Input: inputTokens({ ...surface, solidCard: containers.input }, typeSize),
    Modal: {
      contentBg: containers.overlay,
      headerBg: containers.overlay,
      footerBg: containers.overlay,
      // 对话框比其余浮层再大一档圆角：它是这一刻唯一在前台的东西。
      borderRadiusLG: 20,
    },
    Dropdown: {
      colorBgElevated: containers.overlay,
      borderRadiusLG: 12,
      paddingBlock: 6,
      fontSize: 14,
    },
    // 卡片与控件使用公开表面；浮层继续使用高不透明度的独立角色。
    Card: {
      borderRadiusLG: 12,
      boxShadowTertiary: 'none',
      colorBgContainer: containers.card,
    },
    Popover: {
      colorBgElevated: containers.overlay,
      borderRadiusLG: 12,
    },
    Tooltip: {
      borderRadius: 12,
      fontSize: 13,
      paddingSM: 10,
      paddingXS: 6,
      colorBgSpotlight: surfaceOf('light').foreground,
      colorTextLightSolid: surfaceOf('light').card,
    },
    Tag: {
      borderRadiusSM: 9999,
      fontSizeSM: 11,
      lineHeightSM: 18 / 11,
    },
    /*
     * **表格贴着窗口走，表头那两个角是方的。**
     *
     * 外框与外圆角早就去掉了（`app-library.module.css` 上那段论证：列表该像访达、
     * 邮件那样贴着窗口，一条 hairline 分行，没有包裹感）。剩下表头两个圆角的后果
     * 比全都圆更糟——左右两边是直的，唯独顶上两个角是圆的，像一张没对齐的贴纸。
     *
     * **改在这一格，不在样式表里逐条盖。** antd 把这个 token 派生成 `tableRadius`，
     * 再铺进七八条规则（`.ant-table`、裸 `table`、`.ant-table-header`、
     * `.ant-table-container`、表头首尾两个 `th`……）。追着它盖是漏定了的：本仓上一版
     * 盖了前两条，漏掉的 `table` 与 `.ant-table-header` 就是用户还看得见那两个圆角的
     * 原因。这一格改掉，那七八条一起变成 0。
     *
     * **只动表格这一格**：`borderRadiusLG` 是整套浮层的大圆角，拍平它会波及
     * Modal / Dropdown / Card / Popover。
     */
    Table: {
      headerBorderRadius: 0,
      colorBgContainer: containers.card,
      headerBg: containers.card,
      rowHoverBg: surface.fillHover,
      rowSelectedBg: surface.fill,
      rowSelectedHoverBg: surface.fillHover,
    },
    Segmented: segmentedTokens(surface, typeSize),
    Slider: {
      // 暗色算法生成的已填充轨道过暗；轨道与手柄直接读交互主色。
      trackBg: surface.brand,
      trackHoverBg: surface.brand,
      handleColor: surface.brand,
      handleActiveColor: surface.brand,
    },
    Upload: {
      colorBorder: surface.border,
    },
    Switch: switchTokens(surface),
  };
}

type Components = NonNullable<ThemeConfig['components']>;

function tabsTokens(surface: Surface): NonNullable<Components['Tabs']> {
  return {
    itemColor: surface.designRoles?.['text-secondary'] ?? surface.subtle,
    inkBarColor: surface.foreground,
    itemSelectedColor: surface.foreground,
    itemHoverColor: surface.designRoles?.['text-primary'] ?? surface.foreground,
    itemActiveColor: surface.designRoles?.['text-primary'] ?? surface.foreground,
    colorPrimaryBorder: 'hsl(var(--tone-blue))',
  };
}

function buttonTokens(surface: Surface, typeSize: number): NonNullable<Components['Button']> {
  const ink = surface.actionInk;
  const fill = ink?.fill ?? surface.brand;
  return {
    colorPrimary: fill,
    ...(ink === undefined ? {} : { colorPrimaryHover: ink.hover, colorPrimaryActive: ink.active }),
    primaryColor: surface.actionForeground ?? primaryTextOn(fill),
    borderRadius: 9999,
    borderRadiusSM: 9999,
    borderRadiusLG: 9999,
    fontSize: (typeSize * 13) / 14,
    fontSizeSM: (typeSize * 13) / 14,
    fontSizeLG: (typeSize * 13) / 14,
    fontWeight: 500,
    controlHeightSM: 28,
    controlHeight: 32,
    controlHeightLG: 36,
    paddingInline: 24,
    paddingInlineSM: 12,
    contentFontSize: 13,
    defaultBg: surface.solidCard ?? surface.card,
    defaultColor: surface.foreground,
    defaultBorderColor: surface.border,
    defaultHoverBg: surface.fillHover,
    defaultHoverColor: surface.foreground,
    defaultHoverBorderColor: surface.border,
    defaultActiveBg: surface.fill,
    defaultActiveColor: surface.foreground,
    defaultActiveBorderColor: surface.border,
    defaultShadow: 'none',
    textHoverBg: surface.fillHover,
    primaryShadow: 'none',
  };
}

function switchTokens(surface: Surface): NonNullable<Components['Switch']> {
  const roles = surface.designRoles ?? designRolesOf('light');
  return {
    trackMinWidth: 36,
    trackHeight: 20,
    handleSize: 16,
    trackPadding: 2,
    trackMinWidthSM: 36,
    trackHeightSM: 20,
    handleSizeSM: 16,
    colorPrimary: roles['switch-on'],
    colorPrimaryHover: roles['switch-on'],
    colorTextQuaternary: roles['switch-off'],
    colorTextTertiary: roles['switch-off'],
    handleBg: roles['switch-thumb-off'],
    handleShadow: 'none',
  };
}

/**
 * **主按钮上那行字用什么颜色。**
 *
 * 字色按填充色计算。用户皮肤的品牌强调色可能是任意亮度。
 * 固定使用浅色文字会让浅底主按钮难以阅读。
 *
 * 判据是**与底色的实际对比度**，在近黑与近白之间取高的那一个。
 *
 * 不拿主题自己的 `foreground` / `card` 当字色：那两档是为**页面底色**挑的，与这颗按钮
 * 的底无关——用户自定义皮肤里主色可能是任意亮度，实测（浅色皮肤那组）会掉到 4.5 以下。
 * 近黑/近白不参与皮肤，因此它们与任何主色的对比都是可算的、稳定的。
 *
 * 结果由 `primary-button-contrast.test.ts` 按 4.5:1 钉着，含自定义皮肤一亮一暗两组。
 */
function primaryTextOn(brand: string): string {
  const luminance = relativeLuminance(brand);
  const onDark = (luminance + 0.05) / 0.05;
  const onLight = 1.05 / (luminance + 0.05);
  return onDark >= onLight ? PRIMARY_TEXT_DARK : PRIMARY_TEXT_LIGHT;
}

/**
 * 主按钮字色的两档。**刻意不接主题通道**（理由见上）：它们要与任意主色都对得上，
 * 而主题通道会跟着皮肤变。不用纯黑纯白是因为那两个在大色块上会显得发涩。
 */
const PRIMARY_TEXT_DARK = 'hsl(0 0% 10%)';
const PRIMARY_TEXT_LIGHT = 'hsl(0 0% 100%)';

/** `hsl(H S% L%)` → 相对亮度（WCAG）。主题里的色值全是这个形态；认不出就按暗底处理。 */
function relativeLuminance(css: string): number {
  const matched = /hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/.exec(css);
  if (matched === null) {
    return 0;
  }
  const hue = Number(matched[1]);
  const saturation = Number(matched[2]) / 100;
  const lightness = Number(matched[3]) / 100;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const second = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const base = lightness - chroma / 2;
  const sector = Math.floor(hue / 60) % 6;
  const rgb = SECTORS[sector]?.(chroma, second) ?? [0, 0, 0];
  const [red, green, blue] = rgb.map((part) => gamma(part + base));
  return 0.2126 * (red ?? 0) + 0.7152 * (green ?? 0) + 0.0722 * (blue ?? 0);
}

const SECTORS: readonly ((chroma: number, second: number) => readonly number[])[] = [
  (c, x) => [c, x, 0],
  (c, x) => [x, c, 0],
  (c, x) => [0, c, x],
  (c, x) => [0, x, c],
  (c, x) => [x, 0, c],
  (c, x) => [c, 0, x],
];

function gamma(value: number): number {
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function segmentedTokens(surface: Surface, typeSize: number): NonNullable<Components['Segmented']> {
  return {
    fontSize: (typeSize * 13) / 14,
    borderRadius: 9999,
    borderRadiusSM: 9999,
    controlHeight: 28,
    trackPadding: 2,
    itemColor: surface.designRoles?.['text-secondary'] ?? surface.subtle,
    itemHoverColor: surface.designRoles?.['text-primary'] ?? surface.foreground,
    trackBg: surface.designRoles?.['segmented-track'] ?? surface.muted,
    itemHoverBg: surface.designRoles?.['segmented-hover-bg'] ?? surface.fillHover,
    itemSelectedBg: surface.designRoles?.['segmented-selected-bg'] ?? surface.card,
    itemSelectedColor: surface.foreground,
  };
}

function inputTokens(surface: Surface, typeSize: number): NonNullable<Components['Input']> {
  return {
    colorBgContainer: surface.solidCard ?? surface.card,
    borderRadius: 8,
    borderRadiusSM: 8,
    borderRadiusLG: 8,
    controlHeightSM: 32,
    fontSize: (typeSize * 13) / 14,
    fontSizeSM: (typeSize * 12) / 14,
    fontSizeLG: typeSize,
    hoverBorderColor: surface.border,
    activeBorderColor: surface.border,
    paddingInline: 16,
    paddingInlineSM: 12,
    activeShadow: 'none',
  };
}
