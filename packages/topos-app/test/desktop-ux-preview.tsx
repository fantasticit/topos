import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { McpConnectorSetup } from '@/features/connectors/ui/McpConnectorSetup.js';
import { ConnectorManagement } from '@/features/connectors/ui/ConnectorCenter.js';
import { RequestCard } from '@/features/conversation/ui/requests/RequestCard.js';
import type { McpPort } from '@/features/mcp/model/mcp-port.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { BrandLockup } from '@/shared/ui/BrandLockup.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import 'antd/dist/reset.css';
const query = new URLSearchParams(location.search);
const scheme = query.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
const phase = query.get('view') === 'ready' ? 'ready' : 'authorizing';
const state = { id: 'attempt', phase, account: '示例账号', url: 'http://127.0.0.1/authorize' };
const noop = () => undefined;
const port = {
  connectConnector: async () => state,
  connectorStatus: async () => state,
  cancelConnector: async () => null,
} as unknown as McpPort;
const definition = {
  id: 'sample',
  name: '腾讯会议',
  description: '示例连接器',
  serverIds: [],
  setup: {
    kind: 'flow' as const,
    introduction: '授权后，可在不同任务中使用已授权能力。',
    steps: [
      { id: 'installing', title: '安装组件', message: '正在安装组件' },
      {
        id: 'authorizing',
        title: '账号授权',
        message: '请打开官方页面，确认账号与授权范围。',
        actionLabel: '打开腾讯会议授权页面',
      },
      { id: 'verifying', title: '检测连接', message: '正在检测连接' },
    ],
  },
};
const connection = {
  id: 'one',
  provider: 'sample',
  name: '示例连接',
  revision: 1,
  workspaceId: 'preview',
  receive: true,
  send: true,
  allowedSenders: [],
  allowedGroups: [],
  sandboxMode: 'workspace-write' as const,
  health: 'ready' as const,
};
function Preview() {
  if (query.get('view') === 'brand') {
    return (
      <main
        data-brand-preview="true"
        style={{
          width: 236,
          margin: 36,
          padding: 32,
          borderRadius: 28,
          background: 'hsl(var(--card))',
        }}
      >
        <BrandLockup />
      </main>
    );
  }
  if (query.get('view') === 'request') {
    return (
      <main
        data-request-boundary
        style={{ margin: 24, display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        <p>执行命令</p>
        <RequestCard
          row={{
            id: 'request',
            kind: 'request',
            seq: 1,
            frozen: true,
            requestType: 'permission',
            status: 'answered',
            approvalScope: 'call',
          }}
        />
        <p>后续内容</p>
      </main>
    );
  }
  if (query.get('view') === 'manage') {
    return (
      <ConnectorManagement
        connection={connection}
        data={{
          catalog: [],
          connections: [connection],
          bindings: [],
          deliveries: [],
          workspaces: [],
        }}
        busy={false}
        error=""
        onClose={noop}
        onUpdate={noop}
        onRemove={() => {
          document.body.dataset.removed = 'true';
        }}
        onReauthorize={noop}
        onTest={noop}
        onRetry={noop}
      />
    );
  }
  return (
    <McpConnectorSetup definition={definition} port={port} onClose={noop} onConnected={noop} />
  );
}
createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme, 15)}>
    <Preview />
  </ConfigProvider>,
);
