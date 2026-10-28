import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

let transcript = emptyTranscript();
const frames = (window as Window & { __TOPOS_HISTORY_FRAMES__?: unknown[] })
  .__TOPOS_HISTORY_FRAMES__;
for (const frame of frames ?? []) {
  transcript = applyFrame(transcript, frame as never);
}

createRoot(document.getElementById('root')!).render(
  <ConfigProvider locale={zhCN} theme={antdTheme(scheme)}>
    <main style={{ width: '100vw', height: '100vh', background: 'hsl(var(--background))' }}>
      <TranscriptPane
        transcript={transcript}
        session={{
          sessionId: 'fixture-session',
          workspaceId: 'fixture-workspace',
          phase: 'idle',
          pendingRequests: [],
        }}
        historicalStatuses={['ok', 'ok']}
      />
    </main>
  </ConfigProvider>,
);
