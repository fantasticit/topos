import { createRoot } from 'react-dom/client';
import type { ReactNode } from 'react';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { surfaceRootOptions, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { useSurfaceAntdTheme } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { useColorScheme } from '@topos/ui/shared/theme/use-scheme.js';
import '@topos/ui/shared/theme/tokens.css';
import './surface.css';
import { BrowserSettings } from './BrowserSettings.js';
import { BrowserTask } from './BrowserTask.js';
function Appearance({ children }: { children: ReactNode }) {
  const scheme = useColorScheme();
  const theme = useSurfaceAntdTheme(scheme);
  return (
    <ConfigProvider theme={theme} locale={zhCN}>
      {children}
    </ConfigProvider>
  );
}
function mount(element: HTMLElement, children: ReactNode) {
  const root = createRoot(element, surfaceRootOptions());
  root.render(<Appearance>{children}</Appearance>);
  return () => root.unmount();
}
export function mountBrowserSettings(element: HTMLElement, client: PluginSurfaceClient) {
  return mount(element, <BrowserSettings client={client} />);
}
export function mountBrowserTask(element: HTMLElement, client: PluginSurfaceClient) {
  return mount(element, <BrowserTask client={client} />);
}
