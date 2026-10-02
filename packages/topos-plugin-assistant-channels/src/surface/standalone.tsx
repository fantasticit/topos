import { ConfigProvider, theme as antdTheme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot, type Root } from 'react-dom/client';
import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';

import { ASSISTANT_CHANNEL_ROUTE_SURFACE } from '../browser.js';
import {
  assistantChannelSurfacePort,
  loadAssistantChannelSurfaceContext,
} from './surface-service.js';
import { ChannelAssistants } from './ui/ChannelAssistants.js';
import './standalone.css';

async function renderAssistantChannels(root: Root, client: PluginSurfaceClient): Promise<void> {
  const context = await loadAssistantChannelSurfaceContext(client);
  document.documentElement.dataset.scheme = context.scheme;
  const port = assistantChannelSurfacePort(client);
  root.render(
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: context.scheme === 'dark' ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
      }}
    >
      <ChannelAssistants
        entering
        models={context.models}
        onOpen={(profile) => {
          void client.call('conversation.open', {
            workspaceId: profile.workspaceId,
            sessionId: profile.sessionId,
          });
        }}
        onWorkspaces={() => {
          const handle = context.targets.workspaces;
          if (handle !== undefined) {
            void client.call('navigation.open', { handle });
          }
        }}
        port={port}
        sessionId=""
      />
    </ConfigProvider>,
  );
}

export async function mountAssistantChannelSurface(element: HTMLElement): Promise<() => void> {
  const root = createRoot(element);
  const client = await connectPluginSurface(ASSISTANT_CHANNEL_ROUTE_SURFACE.id);
  await renderAssistantChannels(root, client);
  return () => {
    root.unmount();
    client.close();
  };
}

const element = document.querySelector<HTMLElement>('#root');
if (element !== null) {
  void mountAssistantChannelSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '消息助理暂时无法打开。请检查插件状态后重试。';
  });
}
