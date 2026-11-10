import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import type { TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';

const requestedRounds = Number.parseInt(
  new URLSearchParams(location.search).get('rounds') ?? '',
  10,
);
const roundCount = Number.isFinite(requestedRounds) ? Math.max(1, requestedRounds) : 120;
function rowsOf(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const detail = '任务状态已经核对，当前轮次包含正文、执行摘要和必要的验证记录。';
    const paragraphs = index % 9 === 0 ? 18 : (index % 5) + 1;
    return [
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
        text: `第 ${String(index + 1)} 个回答：\n\n${Array.from({ length: paragraphs }, () => detail).join('\n\n')}`,
        seq: index * 2 + 2,
        frozen: true,
      },
    ];
  }).flat();
}

function Fixture() {
  const [count, setCount] = useState(roundCount);
  useEffect(() => {
    const append = () => setCount((current) => current + 1);
    window.addEventListener('fixture-append-turn', append);
    return () => window.removeEventListener('fixture-append-turn', append);
  }, []);
  const rows = rowsOf(count);
  const transcript: TranscriptState = { rows, lastSeq: rows.length, seen: new Set<string>() };
  return (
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
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
