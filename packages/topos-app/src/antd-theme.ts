import { theme, type ThemeConfig } from 'antd';

import { surfaceOf, type ColorScheme, type Surface } from './theme.js';

export function antdTheme(
  scheme: ColorScheme,
  typeSize = 15,
  wallpaper = false,
  surface: Surface = surfaceOf(scheme),
): ThemeConfig {
  const dark = scheme === 'dark';
  const layoutBg = wallpaper ? 'transparent' : surface.background;
  const bodyBg = wallpaper ? 'transparent' : surface.card;
  return {
    algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorBgBase: surface.card,
      colorTextBase: surface.foreground,
      colorBgLayout: layoutBg,
      colorBgContainer: surface.card,
      colorBgElevated: surface.card,
      colorText: surface.foreground,
      colorTextPlaceholder: surface.subtle,
      colorBorder: surface.border,
      colorBorderSecondary: surface.border,
      colorFillSecondary: surface.muted,
      // **主色接在品牌色上**。不接的话界面上会同时存在两种主色：
      // 我们自己画的锚点，和 antd 默认那个蓝。
      colorPrimary: surface.brand,
      colorLink: surface.brand,
      controlOutlineWidth: 0,
      borderRadius: 8,
      fontFamily: 'var(--font), ui-sans-serif, system-ui, sans-serif',
      fontSize: typeSize,
    },
    components: {
      Layout: {
        siderBg: layoutBg,
        bodyBg,
        headerBg: 'transparent',
      },
      Menu: {
        itemBg: 'transparent',
        itemSelectedBg: surface.muted,
        itemSelectedColor: surface.foreground,
      },
      Button: {
        colorPrimary: surface.brand,
        primaryShadow: 'none',
      },
      Select: {
        optionSelectedBg: surface.background,
        optionSelectedColor: surface.foreground,
        optionActiveBg: surface.background,
        colorBgElevated: surface.card,
        activeBorderColor: surface.border,
        hoverBorderColor: surface.border,
        activeOutlineColor: 'transparent',
      },
      Input: {
        hoverBorderColor: surface.border,
        activeBorderColor: surface.border,
        activeShadow: 'none',
      },
      Modal: {
        contentBg: surface.card,
        headerBg: surface.card,
        footerBg: surface.card,
      },
      Dropdown: {
        colorBgElevated: surface.card,
      },
      Slider: {
        trackBg: surface.border,
        railBg: surface.muted,
        handleColor: surface.foreground,
        handleActiveColor: surface.foreground,
      },
      Upload: {
        colorBorder: surface.border,
      },
      Switch: {
        colorPrimary: surface.brand,
      },
      Tabs: {
        itemSelectedColor: surface.foreground,
        inkBarColor: surface.foreground,
        itemHoverColor: surface.foreground,
        itemActiveColor: surface.foreground,
      },
    },
  };
}
