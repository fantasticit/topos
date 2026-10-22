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
  pluginId: '@fixture/records',
  pluginState: 'active',
  id: 'records',
  title: '运行记录',
  icon: 'pulse',
  slot: 'conversation-overlay',
  layout: 'panel',
  lifecycle: 'runtime',
} as const;
const params = new URLSearchParams(window.location.search);
const embedded = params.has('embedded');
const surfacePath = params.get('surfacePath');
const bridge = {
  previewOrigin: window.location.origin,
  async call(method: string) {
    if (method === 'session.replay') {
      const prompt = Array.from({ length: 18 }, (_, index) => `第 ${index + 1} 段运行记录。`).join(
        '\n\n',
      );
      return {
        events: 48,
        runs: [
          {
            runId: 'run-layout',
            status: 'ok',
            turns: 1,
            steps: 40,
            durationMs: 4_200,
            warnings: [],
            entries: [
              { kind: 'system-prompt', seq: 1, at: 1_000, text: prompt },
              ...Array.from({ length: 40 }, (_, index) => ({
                kind: 'assistant',
                seq: index + 2,
                at: 1_100 + index * 50,
                durationMs: 30,
                text: `第 ${index + 1} 条记录`,
                toolCalls: [],
              })),
            ],
          },
        ],
      };
    }
    return {
      path:
        surfacePath ??
        (embedded
          ? '/test/fixtures/embedded-scroll-surface.ts'
          : '/test/trajectory-modal-child.html'),
      nonce: 'preview-nonce',
      sessionToken: 'preview-session',
      generation: 1,
      ...(embedded ? { execution: 'embedded', exportName: 'mountPluginSurface' } : {}),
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
