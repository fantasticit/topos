import type { SessionReplay } from '@topos/core/observability';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';

import { TrajectoryPane } from '@/surface/ui/TrajectoryPane.js';
import 'antd/dist/reset.css';
import '@/surface/standalone.css';

const longPrompt = Array.from(
  { length: 18 },
  (_, index) => `第 ${String(index + 1)} 段运行约束。记录必须可重建，详情必须保持可读。`,
).join('\n\n');
const recordCount = new URLSearchParams(window.location.search).has('short') ? 1 : 40;
const replay: SessionReplay = {
  events: 48,
  runs: [
    {
      runId: 'run-layout',
      status: 'ok',
      turns: 1,
      steps: recordCount,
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
  <ConfigProvider locale={zhCN}>
    <TrajectoryPane
      active
      codePreview={({ name, text }) => <pre data-code-name={name}>{text}</pre>}
      load={async () => replay}
      onHeightChange={(height) => {
        root.dataset.reportedHeight = String(height);
      }}
      pulse={0}
      sessionId="layout-session"
    />
  </ConfigProvider>,
);
