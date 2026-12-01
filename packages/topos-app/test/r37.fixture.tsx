import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type {
  GuiRow,
  TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { ScrollToLatest } from '@/features/conversation/ui/transcript/ScrollToLatest.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/ui/markdown.css';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
const rows: GuiRow[] = [
  {
    id: 'question',
    kind: 'text',
    role: 'user',
    text: '历史问题\n\n'.repeat(35),
    seq: 1,
    frozen: true,
  },
  {
    id: 'thinking',
    kind: 'think',
    text: '核对历史材料与结果。\n\n'.repeat(60),
    seq: 2,
    frozen: true,
  },
  {
    id: 'tool',
    kind: 'tool',
    name: 'inspect',
    callId: 'inspect-history',
    status: 'ok',
    preview: '已核对材料\n'.repeat(100),
    seq: 3,
    frozen: true,
  },
  { id: 'answer', kind: 'text', role: 'assistant', text: '历史答复已完成。', seq: 4, frozen: true },
];
const transcript: TranscriptState = { rows, lastSeq: 4, seen: new Set() };
function Fixture() {
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <main style={{ height: '100vh', width: '100vw' }}>
        <TranscriptPane
          transcript={transcript}
          session={{
            sessionId: 'history',
            workspaceId: 'fixture',
            phase: 'idle',
            pendingRequests: [],
          }}
          historicalStatuses={['ok']}
          scrollPaneRef={setPane}
        />
        <ScrollToLatest pane={pane} stickKey={transcript.lastSeq} />
      </main>
    </ConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
