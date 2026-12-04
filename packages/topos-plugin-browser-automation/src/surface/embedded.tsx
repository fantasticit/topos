/** 设置页的装载入口：宿主把它打进的自包含模块挂到设置面板里。 */
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { surfaceRootOptions, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { useSurfaceAntdTheme } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { useColorScheme } from '@topos/ui/shared/theme/use-scheme.js';
import '@topos/ui/shared/theme/tokens.css';
import './surface.css';
import { BrowserSettings } from './BrowserSettings.js';

function Page({ client }: { client: PluginSurfaceClient }) {
  const scheme = useColorScheme();
  const theme = useSurfaceAntdTheme(scheme);
  return (
    <ConfigProvider theme={theme} locale={zhCN}>
      <BrowserSettings client={client} />
    </ConfigProvider>
  );
}

export function mountBrowserSettings(element: HTMLElement, client: PluginSurfaceClient) {
  const root = createRoot(element, surfaceRootOptions());
  root.render(<Page client={client} />);
  return () => root.unmount();
}
