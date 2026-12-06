/**
 * 嵌入式界面的装载入口：宿主把它打进的自包含模块挂到设置面板（`mountBrowserSettings`）或对话右侧
 * 页签（`mountLiveView`，U30）里。
 */
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { surfaceRootOptions, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { useSurfaceAntdTheme } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { useColorScheme } from '@topos/ui/shared/theme/use-scheme.js';
import '@topos/ui/shared/theme/tokens.css';
import './surface.css';
import { BrowserSettings } from './BrowserSettings.js';
import { LiveView } from './LiveView.js';

function Themed({ children }: { children: ReactNode }) {
  const scheme = useColorScheme();
  const theme = useSurfaceAntdTheme(scheme);
  return (
    <ConfigProvider theme={theme} locale={zhCN}>
      {children}
    </ConfigProvider>
  );
}

export function mountBrowserSettings(element: HTMLElement, client: PluginSurfaceClient) {
  const root = createRoot(element, surfaceRootOptions());
  root.render(
    <Themed>
      <BrowserSettings client={client} />
    </Themed>,
  );
  return () => root.unmount();
}

/** 会话标识取自宿主的 `conversation.current`；取不到时什么都不挂，页签保持不出现。 */
export async function mountLiveView(element: HTMLElement, client: PluginSurfaceClient) {
  const root = createRoot(element, surfaceRootOptions());
  const current = (await client.call('conversation.current').catch(() => undefined)) as
    { sessionId?: unknown } | undefined;
  if (typeof current?.sessionId === 'string') {
    root.render(
      <Themed>
        <LiveView client={client} sessionId={current.sessionId} />
      </Themed>,
    );
  }
  return () => root.unmount();
}
