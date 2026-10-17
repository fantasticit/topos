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

const bridge = {
  async call(method: string): Promise<unknown> {
    if (method === 'plugin.process-grants.preview') {
      return {
        token: 'preview-token',
        offers: [
          {
            path: '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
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
        ],
      };
    }
    return { accepted: true };
  },
};

function Preview() {
  const { authorize, dialog } = useProcessGrantPrompt(bridge, '@topos/plugin-external-agent', true);
  useEffect(() => {
    void authorize([
      { requestId: 'external-profile-check', executableId: 'codex', command: 'codex' },
      { requestId: 'external-task-runtime', executableId: 'git', command: 'git' },
    ]);
  }, [authorize]);
  return <>{dialog}</>;
}

createRoot(document.getElementById('root')!).render(
  <ConfigProvider locale={zhCN} theme={antdTheme('light')}>
    <Preview />
  </ConfigProvider>,
);
