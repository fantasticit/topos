import { createRoot } from 'react-dom/client';
import type { ReactNode } from 'react';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { surfaceRootOptions, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { useSurfaceAntdTheme } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { useColorScheme } from '@topos/ui/shared/theme/use-scheme.js';
import '@topos/ui/shared/theme/tokens.css';
import './surface.css';
import { LocalInputSettings } from './LocalInputSettings.js';
import { CaptureWorkspace } from './CaptureWorkspace.js';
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
export function mountLocalInputSettings(element: HTMLElement, client: PluginSurfaceClient) {
  return mount(element, <LocalInputSettings client={client} />);
}
export function mountCaptureWorkspace(element: HTMLElement, client: PluginSurfaceClient) {
  return mount(element, <CaptureWorkspace client={client} />);
}
