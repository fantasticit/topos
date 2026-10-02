import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { DiagnosticsCenter } from '@/features/diagnostics/ui/DiagnosticsCenter.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';
import './gallery.css';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';

const report = {
  diagnostics: [],
  endpoint: {
    configured: true,
    missing: [],
    reachable: true,
    detail: 'HTTP 404',
    sources: {
      userId: 'default',
      workspaceId: 'file',
      baseUrl: 'file',
      apiKey: 'file',
      model: 'file',
    },
  },
  sandbox: {
    available: true,
    backend: 'seatbelt',
    enforcement: 'full',
    required: 'full',
    detail: '命令执行隔离已就绪',
  },
  skills: { discovered: true, names: ['impeccable'], detail: '技能目录可读取' },
} as const;

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <div className="scope" data-scheme={scheme}>
      <div className="wrap">
        <ConfigProvider theme={antdTheme(scheme)}>
          <DiagnosticsCenter
            onCheck={async () => ({ facts: report, sandboxRemedy: '' })}
            onInspect={async () => {
              throw new Error('预览页没有运行明细');
            }}
            failedRuns={[]}
          />
        </ConfigProvider>
      </div>
    </div>,
  );
}
