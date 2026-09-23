import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';

import type { TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';

const rows = Array.from({ length: 120 }, (_, index) => [
  {
    id: `user-${String(index)}`,
    kind: 'text' as const,
    role: 'user' as const,
    text: `第 ${String(index + 1)} 个问题：请核对这一轮的任务状态与产出。`,
    seq: index * 2 + 1,
    frozen: true,
  },
  {
    id: `answer-${String(index)}`,
    kind: 'text' as const,
    role: 'assistant' as const,
    text: `第 ${String(index + 1)} 个回答：任务状态已经核对，当前轮次包含一段正文和必要的执行摘要。`,
    seq: index * 2 + 2,
    frozen: true,
  },
]).flat();

const transcript: TranscriptState = {
  rows,
  lastSeq: rows.length,
  seen: new Set<string>(),
};

createRoot(document.getElementById('root')!).render(
  <ConfigProvider locale={zhCN} theme={antdTheme('light')}>
    <main style={{ width: '100vw', height: '100vh', background: 'hsl(var(--background))' }}>
      <TranscriptPane
        transcript={transcript}
        session={{
          sessionId: 'long-conversation',
          workspaceId: 'workspace',
          phase: 'idle',
          pendingRequests: [],
        }}
      />
    </main>
  </ConfigProvider>,
);
