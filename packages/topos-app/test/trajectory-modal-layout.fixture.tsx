import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';
import type { SessionReplay } from '@topos/core/observability';
import { ConversationViews } from '@/app/composition/ConversationViews.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';

const longPrompt = Array.from(
  { length: 18 },
  (_, index) => `第 ${String(index + 1)} 段运行约束。记录必须可重建，详情必须保持可读。`,
).join('\n\n');

const scheme =
  new URLSearchParams(window.location.search).get('scheme') === 'dark' ? 'dark' : 'light';
if (scheme === 'dark') {
  document.documentElement.dataset['scheme'] = 'dark';
}

const recordCount = new URLSearchParams(window.location.search).has('short') ? 1 : 40;

const replay: SessionReplay = {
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
        { kind: 'system-prompt', seq: 1, at: 1_000, text: longPrompt },
        ...Array.from({ length: recordCount }, (_, index) => ({
          kind: 'assistant' as const,
          seq: index + 2,
          at: 1_100 + index * 50,
          durationMs: 30,
          text: `第 ${String(index + 1)} 条模型记录`,
          toolCalls: [],
        })),
      ],
    },
  ],
};

const root = document.getElementById('root');
if (root === null) {
  throw new Error('缺少轨迹布局夹具根节点');
}

createRoot(root).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <ConversationViews
      enabled
      load={async () => replay}
      onClose={() => undefined}
      open
      pulse={0}
      sessionId="layout-session"
      sessionTitle="轨迹弹窗布局夹具"
    >
      <main>对话正文</main>
    </ConversationViews>
  </ConfigProvider>,
);
