import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import { ExternalConnectorCenter } from '@/features/connectors/ui/ExternalConnectorCenter';
import { createMcpPort } from '@/features/mcp/data/mcp-port';
import { openHostBridge } from '@/platform/host/host-bridge';
import { discoverHostEndpoint } from '@/platform/host/host-endpoint';
import { capabilityRowsOf } from '@/features/capabilities/data/capability-commands';
import { antdTheme } from '@/shared/theme/antd-theme';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';
const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
const view = createRoot(document.getElementById('root')!);
async function boot() {
  const endpoint = await discoverHostEndpoint(window);
  if (!endpoint) {
    throw new Error('验证页面未连接到宿主。');
  }
  const bridge = await openHostBridge(endpoint);
  const capabilities = capabilityRowsOf(await bridge.call('capability.list'));
  const port = createMcpPort(bridge, capabilities);
  if (!port) {
    throw new Error('验证宿主未开启外部工具能力。');
  }
  if (new URLSearchParams(location.search).get('preview') === 'meeting') {
    Object.assign(port, {
      connectTencentMeeting: async () => ({
        id: 'preview',
        phase: 'authorizing',
        url: 'https://meeting.tencent.com/marketplace/tencentmeeting-cli-auth.html?code=preview',
      }),
      tencentMeetingStatus: async () => ({
        id: 'preview',
        phase: 'authorizing',
        url: 'https://meeting.tencent.com/marketplace/tencentmeeting-cli-auth.html?code=preview',
      }),
      cancelTencentMeeting: async () => ({ id: 'preview', phase: 'cancelled' }),
    });
  }
  window.addEventListener('pagehide', () => bridge.close(), { once: true });
  view.render(
    <ConfigProvider locale={zhCN} theme={antdTheme(scheme)}>
      <main style={{ padding: 24 }}>
        <ExternalConnectorCenter port={port} />
      </main>
    </ConfigProvider>,
  );
}
void boot().catch((error: unknown) => view.render(<p role="alert">{String(error)}</p>));
