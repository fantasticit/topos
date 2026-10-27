import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';
import { createElement, useSyncExternalStore, type ReactNode } from 'react';
import { ConfigProvider, type ThemeConfig } from 'antd';
import zhCN from 'antd/locale/zh_CN';

function subscribeAppearance(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-scheme', 'style'],
  });
  return () => observer.disconnect();
}

function appearanceSnapshot() {
  const root = document.documentElement;
  return `${root.dataset.scheme ?? ''}:${root.style.getPropertyValue('--type-size')}`;
}

/** 嵌入页面共享宿主文档的外观标记，仅更新配置，不卸载页面或提醒。 */
export function CalendarAppearance(props: { initialTheme: ThemeConfig; children: ReactNode }) {
  const snapshot = useSyncExternalStore(subscribeAppearance, appearanceSnapshot, () => '');
  const [scheme, size] = snapshot.split(':');
  const theme =
    scheme === 'dark' || scheme === 'light'
      ? antdTheme(scheme, Number.parseFloat(size ?? '') || undefined)
      : props.initialTheme;
  return createElement(
    ConfigProvider,
    { locale: zhCN, theme, button: { autoInsertSpace: false } },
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
