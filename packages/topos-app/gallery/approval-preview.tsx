/** 真实界面离线夹具：明确阻断宿主发现与换票，不执行命令或操作用户授权。 */
import { createRoot } from 'react-dom/client';
import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import type { PendingRequest } from '@/platform/host/contracts/pending-request.js';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/ui/markdown.css';
import '@/shared/theme/antd-button.css';

// App 缺省会自动发现宿主；不传 bridge 并不代表离线。
delete window.__TOPOS_PORT;
const previewFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  if (url.pathname.startsWith('/__topos-')) {
    return Promise.resolve(new Response(null, { status: 404 }));
  }
  return previewFetch(input, init);
};

const params = new URLSearchParams(location.search);
const command = Array.from(
  { length: params.has('long') ? 60 : 1 },
  () => "Get-Content 'D:\\Projects\\topos\\README.md' -Encoding UTF8",
).join('\n');
const target = {
  kind: 'command',
  shell: 'powershell',
  cwd: 'D:\\Projects\\topos',
  sandboxMode: 'danger-full-access',
  commandHash: 'a'.repeat(64),
} as const;
const pending: PendingRequest = {
  id: 'preview',
  request: {
    type: 'permission',
    toolName: 'PowerShell',
    approvalMode: 'standard',
    target,
    command,
    violation: { ...target, kind: 'command.exact', command },
    candidates: [
      { id: 'once', action: 'allow', scope: 'call' },
      { id: 'task', action: 'allow', scope: 'session', matcher: target },
      { id: 'workspace', action: 'allow', scope: 'workspace', matcher: target },
      { id: 'reject', action: 'deny', scope: 'call' },
      { id: 'never', action: 'deny', scope: 'workspace', matcher: target },
      {
        id: 'pattern',
        action: 'allow',
        scope: 'workspace',
        matcher: {
          kind: 'command-pattern',
          shell: target.shell,
          cwd: target.cwd,
          sandboxMode: target.sandboxMode,
          patterns: ['Get-Content *', 'Get-ChildItem *', 'Select-Object *'],
        },
      },
    ],
  },
};
createRoot(document.getElementById('root')!).render(
  <App
    initial={{
      ...initialState(),
      route: 'transcript',
      workspaceId: 'preview',
      currentSessionId: 'preview',
      scheme: params.get('scheme') === 'dark' ? 'dark' : 'light',
      sidebarCollapsed: innerWidth < 700,
      sandboxMode: 'danger-full-access',
      sessions: [
        {
          sessionId: 'preview',
          workspaceId: 'preview',
          phase: 'needs-input',
          pendingRequests: [pending],
          title: '审批面板实现验收（不会执行命令）',
        },
      ],
    }}
    transcript={{
      lastSeq: 2,
      seen: new Set(),
      rows: [
        {
          id: 'intro',
          kind: 'text',
          seq: 1,
          frozen: true,
          text: '任务上下文应当保持可读。审批完整命令仅展示一次，长内容内部滚动，操作栏始终可达。',
        },
        {
          id: 'denied',
          kind: 'tool',
          seq: 2,
          frozen: true,
          callId: 'denied',
          name: 'PowerShell',
          status: 'rejected',
          reason: '该操作命中拒绝规则，未执行。可在设置 → 安全中心 → 审批规则中管理授权。',
        },
      ],
    }}
  />,
);
