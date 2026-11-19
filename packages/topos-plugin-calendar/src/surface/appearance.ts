import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { createElement, type ReactNode } from 'react';
import { theme, type ThemeConfig } from 'antd';
import zhCN from 'antd/locale/zh_CN';

/** 嵌入页面共享宿主文档的外观标记，仅更新配置，不卸载页面或提醒。 */
export function CalendarAppearance(props: { initialTheme: ThemeConfig; children: ReactNode }) {
  return createElement(
    SurfaceConfigProvider,
    {
      locale: zhCN,
      scheme: props.initialTheme.algorithm === theme.darkAlgorithm ? 'dark' : 'light',
      typeSize: props.initialTheme.token?.fontSize,
      button: { autoInsertSpace: false },
    },
    props.children,
  );
}

/** 独立 React 根复用平台主题，不能依赖宿主的 React Context 跨根传递。 */
export async function calendarThemeOf(client: Pick<PluginSurfaceClient, 'call'>) {
  try {
    const value = (await client.call('appearance.tokens')) as {
      appearance?: { scheme?: unknown; typeSize?: unknown };
    } | null;
    return antdTheme(
      value?.appearance?.scheme === 'dark' ? 'dark' : 'light',
      typeof value?.appearance?.typeSize === 'number' ? value.appearance.typeSize : undefined,
    );
  } catch {
    return antdTheme('light');
  }
}
