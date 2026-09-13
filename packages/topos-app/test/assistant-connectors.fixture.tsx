import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import { ChannelAssistants } from '@/features/connectors/ui/ChannelAssistants';
import { ExternalConnectorCenter } from '@/features/connectors/ui/ExternalConnectorCenter';
import type { ConnectorPort } from '@/features/connectors/model/connector-port';
import { antdTheme } from '@/shared/theme/antd-theme';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/native-chrome.css';
import 'antd/dist/reset.css';

const params = new URLSearchParams(location.search);
const scheme = params.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
const unused = async (): Promise<never> => {
  throw new Error('此夹具不执行外部操作');
};
const profile = {
  id: 'a',
  revision: 1,
  name: '本地助理',
  workspaceId: 'w',
  sessionId: 'assistant-a',
  sandboxMode: 'read-only' as const,
  enabled: true,
};
const port: ConnectorPort = {
  load: async () => ({
    catalog: ['weixin', 'feishu'].map((id) => ({
      id,
      name: id === 'weixin' ? '微信助理' : '飞书集成',
      description:
        id === 'weixin'
          ? '通过微信直接向助理发送任务，执行结果回复到微信聊天窗口。'
          : '接入飞书机器人，在私聊中向助理发送任务并接收执行结果。',
      auth: 'qr' as const,
      capabilities: {
        receiveTasks: true,
        reply: true,
        sendProactive: 'supported' as const,
        groups: true,
      },
    })),
    connections: [],
    bindings: [],
    deliveries: [],
    workspaces: [{ id: 'w', name: '默认工作区' }],
  }),
  begin: async (provider) => ({
    id: 'fixture',
    provider,
    status: 'waiting',
    qr: 'https://open.feishu.cn/',
    expiresAt: Date.now() + 600000,
  }),

  poll: async () => ({
    id: 'fixture',
    provider: 'feishu',
    status: 'waiting',
    qr: 'https://open.feishu.cn/',
    expiresAt: Date.now() + 600000,
  }),
  cancel: async () => undefined,
  configure: unused,
  update: unused,
  remove: unused,
  testSend: unused,
  retry: unused,
  assistants: {
    load: async () => ({ assistants: [profile], workspaces: [{ id: 'w', name: '默认工作区' }] }),
    open: async () => profile,
    save: unused,
    remove: unused,
  },
};
const mcp = {
  load: async () => ({ version: 1 as const, servers: [] }),
  configureManaged: unused,
  upsert: unused,
  remove: unused,
  setEnabled: unused,
  test: unused,
  activate: unused,
  import: unused,
};
createRoot(document.getElementById('root')!).render(
  <ConfigProvider locale={zhCN} theme={antdTheme(scheme)}>
    <main style={{ padding: 24 }}>
      {params.get('view') === 'connectors' ? (
        <ExternalConnectorCenter port={mcp} />
      ) : (
        <ChannelAssistants
          port={port}
          entering
          sessionId=""
          onOpen={() => undefined}
          onWorkspaces={() => undefined}
        />
      )}
    </main>
  </ConfigProvider>,
);
