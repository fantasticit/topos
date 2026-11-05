import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import zhCN from 'antd/locale/zh_CN';
import { createRoot, type Root } from 'react-dom/client';
import {
  surfaceRootOptions,
  connectPluginSurface,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';

import { ASSISTANT_CHANNEL_CONFIG_SURFACE } from '../browser.js';
import {
  assistantChannelSurfacePort,
  loadAssistantChannelSurfaceContext,
} from './surface-service.js';
import { ChannelAssistants } from './ui/ChannelAssistants.js';
import './standalone.css';

async function renderAssistantChannels(root: Root, client: PluginSurfaceClient): Promise<void> {
  const context = await loadAssistantChannelSurfaceContext(client);
  const port = assistantChannelSurfacePort(client);
  root.render(
    <SurfaceConfigProvider
      locale={zhCN}
      scheme={context.scheme}
      typeSize={14}
      button={{ autoInsertSpace: false }}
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
    </SurfaceConfigProvider>,
  );
}

export async function mountAssistantChannelSurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
): Promise<() => void> {
  const root = createRoot(element, surfaceRootOptions());
  const ownsClient = providedClient === undefined;
  const client =
    providedClient ??
    (await connectPluginSurface(ASSISTANT_CHANNEL_CONFIG_SURFACE.id, { waitForThemeCommit: true }));
  if (ownsClient) {
    document.documentElement.dataset.scheme = (
      await loadAssistantChannelSurfaceContext(client)
    ).scheme;
  }
  await renderAssistantChannels(root, client);
  return () => {
    root.unmount();
    if (ownsClient) {
      client.close();
    }
  };
}

const element = document.querySelector<HTMLElement>(
  '[data-plugin-standalone="assistant-channels"]',
);
if (element !== null) {
  void mountAssistantChannelSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '消息助理暂时无法打开。请检查插件状态后重试。';
  });
}
