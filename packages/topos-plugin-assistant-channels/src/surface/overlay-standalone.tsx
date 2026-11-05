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

import { ASSISTANT_CHANNEL_OVERLAY_SURFACE } from '../browser.js';
import { loadAssistantChannelSurfaceContext } from './surface-service.js';
import { ChannelOverlay } from './ui/ChannelOverlay.js';
import './standalone.css';

async function renderOverlay(root: Root, client: PluginSurfaceClient): Promise<void> {
  const context = await loadAssistantChannelSurfaceContext(client);
  root.render(
    <SurfaceConfigProvider
      locale={zhCN}
      scheme={context.scheme}
      typeSize={14}
      button={{ autoInsertSpace: false }}
    >
      <ChannelOverlay client={client} models={context.models} />
    </SurfaceConfigProvider>,
  );
}

export async function mountAssistantChannelOverlay(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
): Promise<() => void> {
  const root = createRoot(element, surfaceRootOptions());
  const ownsClient = providedClient === undefined;
  const client =
    providedClient ??
    (await connectPluginSurface(ASSISTANT_CHANNEL_OVERLAY_SURFACE.id, {
      waitForThemeCommit: true,
    }));
  if (ownsClient) {
    document.documentElement.dataset.scheme = (
      await loadAssistantChannelSurfaceContext(client)
    ).scheme;
  }
  await renderOverlay(root, client);
  return () => {
    root.unmount();
    if (ownsClient) {
      client.close();
    }
  };
}

const element = document.querySelector<HTMLElement>(
  '[data-plugin-standalone="assistant-channel-settings"]',
);
if (element !== null) {
  void mountAssistantChannelOverlay(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '助理设置暂时无法打开。请检查插件状态后重试。';
  });
}
