import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';

import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/theme/antd-modal.css';

import { ConversationOverlays } from '@/app/composition/ConversationOverlays.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';

const surface = {
  pluginId: '@topos/plugin-trajectory',
  pluginState: 'active',
  id: 'records',
  title: '运行记录',
  icon: 'pulse',
  slot: 'conversation-overlay',
  layout: 'panel',
  lifecycle: 'runtime',
} as const;
const bridge = {
  previewOrigin: window.location.origin,
  async call() {
    return {
      path: '/test/trajectory-modal-child.html',
      nonce: 'preview-nonce',
      sessionToken: 'preview-session',
      generation: 1,
    };
  },
  attach() {},
  subscribe: () => () => undefined,
  close() {},
  closed: new Promise<void>(() => undefined),
};

createRoot(document.getElementById('root')!).render(
  <ConfigProvider locale={zhCN} theme={antdTheme('light')}>
    <ConversationOverlays
      bridge={bridge}
      conversation={{ sessionId: 'session-1', title: '简短运行', pulse: 1 }}
      surface={surface}
      onClose={() => undefined}
    >
      <div />
    </ConversationOverlays>
  </ConfigProvider>,
);
