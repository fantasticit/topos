/**
 * 正文里的工作区文件链接（topos-workspace-file-links）：真实的会话视图 + 真实的文件栏 hook，
 * 只把后台服务换成一张内存里的工作区。点正文里的链接，右栏「工作区文件」打开并预览。
 */
import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';

import { ConversationWorkspace } from '@/app/composition/ConversationWorkspace.js';
import { WorkspaceHeader } from '@/app/composition/WorkspaceHeader.js';
import { initialState } from '@/app/composition/app-state.js';
import { useWorkspaceFileColumn } from '@/app/composition/use-workspace-file-column.js';
import type { TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { RpcError } from '@/platform/host/rpc-client.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';

const params = new URLSearchParams(location.search);
const scheme = params.get('scheme') === 'dark' ? 'dark' : 'light';
const waitForPreview = params.has('waitForPreview');
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';

/** 内存里的工作区。根目录在宿主那一侧叫 `/ws`，界面从头到尾拿不到它。 */
const FILES: Record<string, string> = {
  'out/a.png': 'iVBORw0KGgo=',
  'notes/b.md': btoa('# Notes'),
};

function rejectWith(code: string): never {
  throw new RpcError(-32000, '宿主消息', { code });
}

const bridge = {
  async call(method: string, params: Record<string, unknown> = {}) {
    const path = String(params['path'] ?? '');
    if (method === 'workspace.browser.list') {
      const prefix = path === '' ? '' : `${path}/`;
      const names = new Map<string, 'file' | 'directory'>();
      for (const file of Object.keys(FILES).filter((name) => name.startsWith(prefix))) {
        const [head, ...tail] = file.slice(prefix.length).split('/');
        names.set(head ?? '', tail.length > 0 ? 'directory' : 'file');
      }
      return {
        entries: [...names].map(([name, kind]) => ({ name, kind, path: `${prefix}${name}` })),
        nextOffset: null,
      };
    }
    if (method === 'workspace.browser.read') {
      if (waitForPreview) {
        await fetch('/test/workspace-preview-ready');
      }
      const bytes = FILES[path] ?? rejectWith('WORKSPACE_BROWSER_NOT_FOUND');
      const mediaType = path.endsWith('.png') ? 'image/png' : 'text/markdown';
      return { name: path.split('/').at(-1), mediaType, bytes, revision: 'r1', nextOffset: null };
    }
    if (method === 'workspace.browser.revision') {
      return 'r1';
    }
    if (method === 'workspace.browser.locate') {
      return path.startsWith('/ws/')
        ? { path: path.slice('/ws/'.length) }
        : rejectWith('WORKSPACE_BROWSER_OUTSIDE');
    }
    throw new Error(`夹具收到了未声明的调用：${method}`);
  },
} as unknown as HostBridge;

const ANSWER = [
  '已用生图模型重做：[查看新图片](out/a.png)。',
  '',
  '- 设定稿：[设定](/ws/notes/b.md)',
  '- 参考图：[参考](/Volumes/素材/参考.png)',
  '- 共享背景：[背景](../shared/背景.png)',
  '- 旧分镜：[分镜](out/分镜-03.png)',
  '- 配图：![月下云海](out/a.png)',
  '- 拦截：[脚本](javascript:alert(1))',
].join('\n');

const transcript: TranscriptState = {
  lastSeq: 2,
  seen: new Set<string>(),
  rows: [
    { id: 'user', kind: 'text', role: 'user', frozen: true, seq: 1, text: '重做这张图' },
    { id: 'answer', kind: 'text', frozen: true, seq: 2, text: ANSWER },
  ],
};

const state = {
  ...initialState(),
  route: 'transcript' as const,
  currentSessionId: 'fixture-session',
  workspaceId: 'fixture-workspace',
};

function Fixture() {
  const column = useWorkspaceFileColumn(state, bridge);
  return (
    <ConfigProvider locale={zhCN} theme={antdTheme(scheme)}>
      <ConversationWorkspace
        composerPlacement="transcript"
        userName="我"
        current={undefined}
        transcript={transcript}
        files={[]}
        filesOmitted={0}
        fileActions={{
          canReveal: () => false,
          reveal: async () => undefined,
          readOriginal: async () => undefined,
          canDownloadOriginal: () => false,
        }}
        route="transcript"
        sessionId="fixture-session"
        management={null}
        header={({ inspectorOpen, onToggleInspector }) => (
          <WorkspaceHeader
            connected
            current={{ sessionId: 'fixture-session', preview: '重做插图' }}
            navigation={{ state }}
            inspectorOpen={inspectorOpen}
            onToggleInspector={onToggleInspector}
          />
        )}
        composer={<div style={{ padding: 16 }}>继续对话…</div>}
        error={null}
        view={{
          visiblePreview: null,
          visiblePending: null,
          visiblePage: null,
          dismissPagePreview: () => undefined,
          pane: null,
          setPane: () => undefined,
          openTranscriptArtifact: () => undefined,
          openFileEntry: () => undefined,
          setTranscriptPreview: () => undefined,
        }}
        workspaceFiles={column.files}
        onOpenWorkspaceFiles={column.open}
        localReferences={column.references}
      />
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
