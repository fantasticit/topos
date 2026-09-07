import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import { ConnectorCenter } from '@/features/connectors/ui/ConnectorCenter';
import type { ConnectorPort } from '@/features/connectors/model/connector-port';
import { antdTheme } from '@/shared/theme/antd-theme';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/native-chrome.css';
import 'antd/dist/reset.css';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.documentElement.dataset['scrollbar'] = 'styled';
const unused = async (): Promise<never> => {
  throw new Error('未使用的夹具操作');
};
const port: ConnectorPort = {
  load: async () => ({
    catalog: [
      {
        id: 'weixin',
        name: '微信',
        description: '通过微信接收任务，并把结果回复到当前会话。',
        auth: 'credentials',
        setup: {
          title: '连接微信',
          instructions: '完成授权后选择任务工作区。',
          credentialFields: [],
          senderMode: 'authenticated-account',
        },
        capabilities: {
          receiveTasks: true,
          reply: true,
          sendProactive: 'conditional',
          groups: false,
        },
      },
    ],
    connections: [],
    bindings: [],
    deliveries: [],
    workspaces: [],
  }),
  begin: unused,
  poll: unused,
  cancel: unused,
  configure: unused,
  update: unused,
  remove: unused,
  testSend: unused,
  retry: unused,
};
createRoot(document.getElementById('root')!).render(
  <ConfigProvider locale={zhCN} theme={antdTheme(scheme)}>
    <ConnectorCenter port={port} />
  </ConfigProvider>,
);
