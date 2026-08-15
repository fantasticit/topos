import { theme, type ThemeConfig } from 'antd';

import { surfaceOf, type ColorScheme } from './theme.js';

export function antdTheme(scheme: ColorScheme): ThemeConfig {
  const dark = scheme === 'dark';
  const surface = surfaceOf(scheme);
  return {
    algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorBgLayout: surface.background,
      colorBgContainer: surface.card,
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
      fontFamily: 'ui-sans-serif, system-ui, sans-serif',
    },
    components: {
      Layout: {
        siderBg: surface.background,
        bodyBg: surface.card,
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
        optionSelectedBg: surface.muted,
        optionSelectedColor: surface.foreground,
        optionActiveBg: surface.muted,
        activeBorderColor: surface.border,
        hoverBorderColor: surface.border,
        activeOutlineColor: 'transparent',
      },
      Input: {
        hoverBorderColor: surface.border,
        activeBorderColor: surface.border,
        activeShadow: 'none',
      },
      Switch: {
        colorPrimary: theme.getDesignToken().colorSuccess,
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
