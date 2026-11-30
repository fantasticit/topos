import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/theme/button-geometry.css';
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';
import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';
import { ExternalAgentCenter } from '@/surface/ui/ExternalAgentCenter.js';
import type { ExternalAgentPort, ExternalProfile } from '@/surface/model/types.js';
import '@/surface/shared/surface.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
const profiles: ExternalProfile[] = ['codex', 'claude', 'gemini'].map((provider) => ({
  id: provider,
  name: provider,
  provider: provider as ExternalProfile['provider'],
  command: `/usr/local/${'long-directory/'.repeat(12)}${provider}`,
  model: 'long-model-name-'.repeat(15),
  enabled: true,
}));
let saves = 0;
const port: ExternalAgentPort = {
  list: async () => ({ profiles, checks: [] }),
  upsert: async () => {
    if (query.has('failure')) {
      throw new Error('配置无法写入，请检查存储权限后重试。'.repeat(6));
    }
    saves += 1;
    document.documentElement.dataset.saves = String(saves);
  },
  remove: async () => undefined,
  check: async () => ({ state: 'ready', version: 'long-version-'.repeat(20) }),
  authorize: async () => true,
  binding: async () => null,
  tasks: async () => [],
  logs: async () => [],
  diff: async () => {
    throw new Error('本夹具不提供差异读取');
  },
  merge: async () => ({ conflict: false }),
  cancel: async () => undefined,
};

createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    {/* 留出宿主导航及设置容器的宽度，避免用整屏宽度掩盖卡片窄列。 */}
    <main
      style={{
        marginLeft: 'min(260px, 25vw)',
        padding: 24,
        minWidth: 0,
        ...(query.has('compact') ? { width: 290, boxSizing: 'border-box' } : {}),
      }}
    >
      <ExternalAgentCenter port={port} />
    </main>
  </ConfigProvider>,
);
