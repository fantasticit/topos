// 手工验收：真实消息按钮及会话上下文，宿主边界由内存替身提供；不冒充原生验收。
import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import { TaskSessionProvider } from '@/features/conversation/ui/tasks/TaskSession.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/wallpaper-surfaces.css';
import '@/shared/ui/markdown.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
if (query.get('wallpaper') === 'on') {
  document.documentElement.dataset.bgImage = 'on';
}
document.body.style.cssText = 'margin:0;background:hsl(var(--background))';
const rows: GuiRow[] = [
  { id: 'u', role: 'user', text: '请核对消息操作入口。', seq: 1, kind: 'text', frozen: true },
  {
    id: 'a',
    role: 'assistant',
    text: '消息操作保留原有能力，所有按钮使用相同的颜色和交互反馈。',
    seq: 2,
    kind: 'text',
    frozen: true,
  },
];
createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <TaskRuntimeProvider
      workspaceId="w"
      workspaces={[{ id: 'w', name: '验收工作区' }]}
      refresh={async () => undefined}
      open={() => undefined}
      create={async () => undefined}
      select={async () => undefined}
      prefill={() => undefined}
      configureModel={() => undefined}
      modelReady
    >
      <TaskSessionProvider
        ref={{ workspaceId: 'w', sessionId: 's' }}
        rows={rows}
        sessions={[]}
        modelProfileId="model"
        sandboxMode="read-only"
        phase="idle"
        replace={() => undefined}
      >
        <main style={{ height: '100vh', padding: 24 }}>
          <TranscriptPane
            transcript={{ rows, lastSeq: 2, seen: new Set() }}
            session={{ workspaceId: 'w', sessionId: 's', phase: 'idle', pendingRequests: [] }}
          />
        </main>
      </TaskSessionProvider>
    </TaskRuntimeProvider>
  </ConfigProvider>,
);
