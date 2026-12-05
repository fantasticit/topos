import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';

import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/theme/antd-modal.css';

import { useProcessGrantPrompt } from '@/app/routing/plugin-surface-process-grants.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';

// `?scheme=dark` 切暗色；`?binding=entry` 看按程序路径授权的预览（入口路径、不带摘要行）。
const params = new URLSearchParams(location.search);
const scheme = params.get('scheme') === 'dark' ? 'dark' : 'light';
const entry = params.get('binding') === 'entry';
document.documentElement.dataset['scheme'] = scheme;

const contentOffers = [
  {
    path: '/usr/local/bin/worker',
    sha256: `sha256:${'a'.repeat(64)}`,
    cwdKinds: ['user-home', 'workspace'],
    network: true,
    alreadyGranted: false,
  },
  {
    path: '/usr/bin/git',
    sha256: `sha256:${'b'.repeat(64)}`,
    cwdKinds: ['workspace'],
    network: false,
    alreadyGranted: false,
  },
];

const entryOffers = [
  {
    path: '/Users/me/.local/bin/worker',
    sha256: `sha256:${'a'.repeat(64)}`,
    binding: 'entry',
    cwdKinds: ['user-home'],
    network: false,
    alreadyGranted: false,
  },
  {
    path: '/Users/me/.nvm/versions/node/v24.1.0/bin/helper',
    sha256: `sha256:${'b'.repeat(64)}`,
    binding: 'entry',
    cwdKinds: ['user-home'],
    network: false,
    alreadyGranted: false,
  },
];

const bridge = {
  async call(method: string): Promise<unknown> {
    if (method === 'plugin.process-grants.preview') {
      return { token: 'preview-token', offers: entry ? entryOffers : contentOffers };
    }
    return { accepted: true };
  },
};

function Preview() {
  const { authorize, dialog } = useProcessGrantPrompt(bridge, '@fixture/worker', true);
  useEffect(() => {
    void authorize([
      { requestId: 'fixture-check', executableId: 'worker', command: 'worker' },
      { requestId: 'fixture-runtime', executableId: 'git', command: 'git' },
    ]);
  }, [authorize]);
  return <>{dialog}</>;
}

createRoot(document.getElementById('root')!).render(
  <ConfigProvider locale={zhCN} theme={antdTheme(scheme)}>
    <Preview />
  </ConfigProvider>,
);
