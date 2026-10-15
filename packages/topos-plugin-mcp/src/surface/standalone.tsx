import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot, type Root } from 'react-dom/client';
import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';

import { paintSurfaceRoot, surfaceAppearanceOf, type McpSurfaceAppearance } from './appearance.js';
import { createMcpPort } from './data/mcp-port.js';
import { ExternalConnectorCenter } from './connectors/ExternalConnectorCenter.js';
import './standalone.css';

function renderMcp(
  root: Root,
  client: PluginSurfaceClient,
  appearance: McpSurfaceAppearance,
): void {
  root.render(
    <ConfigProvider
      locale={zhCN}
      theme={antdTheme(appearance.scheme, appearance.typeSize)}
      button={{ autoInsertSpace: false }}
    >
      <main className="mcp-page">
        <ExternalConnectorCenter port={createMcpPort(client)} />
      </main>
    </ConfigProvider>,
  );
}

export async function mountMcpSurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
): Promise<() => void> {
  const root = createRoot(element);
  const ownsClient = providedClient === undefined;
  const client = providedClient ?? (await connectPluginSurface('mcp'));
  const appearance = await surfaceAppearanceOf(client);
  if (providedClient === undefined) {
    paintSurfaceRoot(document.documentElement, appearance);
  }
  renderMcp(root, client, appearance);
  return () => {
    root.unmount();
    if (ownsClient) {
      client.close();
    }
  };
}

const element =
  typeof document === 'undefined'
    ? null
    : document.querySelector<HTMLElement>('[data-plugin-standalone="mcp"]');
if (element !== null) {
  void mountMcpSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = 'MCP 服务暂时无法打开。请检查插件状态后重试。';
  });
}
