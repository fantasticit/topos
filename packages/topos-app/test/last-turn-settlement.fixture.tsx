import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';

import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { presentationOf } from '@/shared/lib/presentation.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const transcript: TranscriptState = {
  lastSeq: 5,
  seen: new Set<string>(),
  rows: [
    {
      id: 'prelude',
      kind: 'view',
      frozen: true,
      seq: 1,
      pluginOwner: 'fixture-owner',
      view: presentationOf({ title: '准备工作', blocks: [{ kind: 'text', text: '准备完成' }] }),
    },
    { id: 'user', kind: 'text', role: 'user', frozen: true, seq: 2, text: '整理这份结果' },
    { id: 'think', kind: 'think', frozen: true, seq: 3, text: '核对执行结果与产物' },
    {
      id: 'tool',
      kind: 'tool',
      callId: 'c1',
      name: 'Inspect',
      frozen: true,
      seq: 4,
      preview: '读取执行记录',
      status: 'completed',
    },
    { id: 'answer', kind: 'text', frozen: true, seq: 5, text: '结果已整理，可查看本轮产物。' },
  ],
};

declare global {
  interface Window {
    settleLastTurn?: (status: 'ok' | 'interrupted') => void;
  }
}

function Fixture() {
  const [status, setStatus] = useState<'running' | 'ok' | 'interrupted'>('running');
  window.settleLastTurn = setStatus;
  return (
    <ConfigProvider locale={zhCN} theme={antdTheme(scheme)}>
      <main style={{ width: '100vw', height: '100vh', background: 'hsl(var(--background))' }}>
        <TranscriptPane
          transcript={transcript}
          session={{
            sessionId: 'fixture',
            workspaceId: 'fixture',
            phase: status === 'running' ? 'running' : 'idle',
            pendingRequests: [],
          }}
          historicalDurations={status === 'running' ? [] : [12_400]}
          historicalStatuses={status === 'running' ? [] : [status]}
        />
      </main>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
