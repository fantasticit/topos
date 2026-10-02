import { ConfigProvider, theme as antdTheme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot, type Root } from 'react-dom/client';
import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';

import { ASSISTANT_CHANNEL_OVERLAY_SURFACE } from '../browser.js';
import { loadAssistantChannelSurfaceContext } from './surface-service.js';
import { ChannelOverlay } from './ui/ChannelOverlay.js';
import './standalone.css';

async function renderOverlay(root: Root, client: PluginSurfaceClient): Promise<void> {
  const context = await loadAssistantChannelSurfaceContext(client);
  document.documentElement.dataset.scheme = context.scheme;
  root.render(
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: context.scheme === 'dark' ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
      }}
    >
      <ChannelOverlay client={client} models={context.models} />
    </ConfigProvider>,
  );
}

export async function mountAssistantChannelOverlay(element: HTMLElement): Promise<() => void> {
  const root = createRoot(element);
  const client = await connectPluginSurface(ASSISTANT_CHANNEL_OVERLAY_SURFACE.id);
  await renderOverlay(root, client);
  return () => {
    root.unmount();
    client.close();
  };
}

const element = document.querySelector<HTMLElement>('#root');
if (element !== null) {
  void mountAssistantChannelOverlay(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '助理设置暂时无法打开。请检查插件状态后重试。';
  });
}
