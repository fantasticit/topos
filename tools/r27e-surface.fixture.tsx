/** 跨包验收夹具：只替换控制端口，呈现真实插件设置组件。 */
import 'antd/dist/reset.css';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { ProfileView } from '@fixture/companions/ProfileView.js';
import { createPort } from '@fixture/companions/port.js';
import { ChannelSettings } from '@fixture/channels/ui/ChannelSettings.js';
import { HubSourceManager } from '@fixture/skills/HubSourceManager.js';
import '@fixture/skills/skill-hub.css';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
const companion = {
  id: 'c',
  name: '伙伴',
  revision: 1,
  workspaceId: 'w',
  followed: true,
  canonicalSessionId: 's',
  conversationId: 'conversation',
  status: 'active',
  definition: {
    schemaVersion: 1,
    definitionId: 'd',
    hash: 'a'.repeat(64),
    persona: { name: '伙伴', source: '', description: '', tools: [] as string[], body: '核对资料' },
  },
} as const;
const port = createPort(
  {
    call: async () => undefined,
    callControl: async (method) => {
      if (method === 'companions.memory.list') {
        return [];
      }
      if (method === 'companions.memory.background.get') {
        return { text: '' };
      }
      if (method === 'companions.tools') {
        return [{ id: 'Read', name: '读取文件', available: true, toolNames: ['Read'] }];
      }
      return companion;
    },
    onLocation: () => () => undefined,
  },
  'w',
);
const channelPort = {
  load: async () => ({
    catalog: [],
    connections: [],
    bindings: [],
    deliveries: [],
    workspaces: [],
  }),
};
function Fixture() {
  const [tab, setTab] = useState('profile');
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <div
        data-fixture-ready
        data-surface-case={query.get('surface')}
        style={{ padding: 24, maxWidth: 760 }}
      >
        {query.get('surface') === 'companions' ? (
          <ProfileView
            port={port}
            companion={companion}
            view={tab}
            navigate={setTab}
            refreshed={async () => undefined}
          />
        ) : null}
        {query.get('surface') === 'channels' ? (
          <ChannelSettings port={channelPort as never} onOpen={() => undefined} />
        ) : null}
        {query.get('surface') === 'skills' ? (
          <HubSourceManager
            settings={{ revision: 1, sources: [], secretsAvailable: false }}
            call={async () => ({}) as never}
            client={{} as never}
            onClose={() => undefined}
            onSaved={() => undefined}
          />
        ) : null}
      </div>
    </ConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
