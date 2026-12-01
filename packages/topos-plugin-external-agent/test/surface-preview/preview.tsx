/**
 * 本插件几块隔离界面的**实现真身**预览（design §23.15 S-APP-11 / 11b / 12 的对照验收）：每一块接一个
 * 本地替身客户端，数据与 UX 初稿同一组示例。`?view=…`、`?scheme=dark`、`?narrow=1`。不连宿主。
 */
import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/ui/markdown.css';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';
import { createRoot } from 'react-dom/client';

import { RuntimesPage } from '@/surface/entries/center.js';
import { TaskDetailsPanel } from '@/surface/entries/details.js';
import { DirectoryPopover } from '@/surface/entries/directory.js';
import { GrantBand } from '@/surface/entries/grant.js';
import { IdentityBand } from '@/surface/entries/identity.js';
import { RunsSection } from '@/surface/entries/runs.js';
import { ConversationSettingsPane } from '@/surface/entries/settings.js';
import { TurnFooters } from '@/surface/entries/turn.js';
import { paintSurfaceRoot } from '@/surface/shared/platform.js';
import '@/surface/shared/surface.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
const narrow = query.get('narrow') === '1';
const view = query.get('view') ?? 'runs';

const PROFILES = [
  { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
  { id: 'gemini', name: 'Gemini CLI', provider: 'gemini', command: 'gemini', enabled: true },
];
const USAGE = {
  inputTokens: 42_000,
  outputTokens: 1_200,
  cachedInputTokens: 30_000,
  cacheWriteInputTokens: 0,
};
const TASKS = [
  {
    id: 't1',
    sessionId: 'child-1',
    ownerSessionId: 's1',
    task: '复核接口与行为测试',
    status: 'running',
    revision: 3,
    profile: PROFILES[0],
    directory: { project: '/Users/demo/sample', cwd: '/Users/demo/sample' },
    queue: [{ id: 'q1', text: '再补一条边界用例', at: 2 }],
    turns: [{ id: 'i1', text: '检查参数校验并补充测试', at: 1, status: 'running', usage: USAGE }],
    observation: { instructionId: 'i1', phase: 'running', lastActivityAt: 1 },
  },
  {
    id: 't2',
    sessionId: 'child-2',
    ownerSessionId: 's1',
    task: '复核接口与行为测试',
    status: 'failed',
    revision: 2,
    error: '需要核对执行结果',
    profile: PROFILES[1],
    directory: { project: '/Users/demo/sample', cwd: '/Users/demo/sample' },
    queue: [],
    turns: [],
  },
];
const ITEMS = TASKS.map((task) => ({
  id: task.id,
  workspaceId: 'w1',
  ownerSessionId: task.ownerSessionId,
  title: task.task,
  profile: task.profile,
  status: task.status,
  revision: task.revision,
  updatedAt: task.id === 't1' ? 2 : 1,
  queued: task.queue.length,
  needsAttention: task.status === 'failed',
}));

function client(): PluginSurfaceClient {
  const controls: Record<string, (params: Record<string, unknown>) => unknown> = {
    'external-agent.list': () => ({
      profiles: PROFILES,
      checks: [{ profileId: 'codex', state: 'ready', checkedAt: Date.now(), version: '0.58.0' }],
      continuation: { enabled: true, warnRatio: 0.7, rotateRatio: 0.85, maxTurns: 3 },
      incrementalContext: true,
    }),
    'external-agent.binding': () =>
      view === 'identity' || view === 'directory'
        ? { sessionId: 's1', agent: 'codex', project: '/Users/demo/Projects/sample' }
        : null,
    'external-agent.tasks': () => TASKS,
    'external-agent.inspect': (params) => TASKS.find((task) => task.id === params.taskId),
    'external-agent.monitor': () => ({
      epoch: 'e',
      version: 1,
      reset: true,
      items: ITEMS,
      total: ITEMS.length,
    }),
    'external-agent.logs': () => [],
    'external-agent.input': () => '检查参数校验并补充测试。',
  };
  const platform: Record<string, (params: Record<string, unknown>) => unknown> = {
    'appearance.tokens': () => ({ appearance: { scheme } }),
    'conversation.current': () => ({ sessionId: 's1', pulse: 1, phase: 'idle' }),
    'workspace.current': () => ({ workspace: { id: 'w1', name: 'sample' } }),
    'composer.draft': () => ({
      addressed: true,
      modelMenu: true,
      engine: { engineId: 'codex', ref: 'codex:sample' },
    }),
    'composer.annotate': () => ({ accepted: true }),
    'composer.holdSend': () => ({ accepted: true }),
    'surface.panel': () => ({
      input: { sessionId: 's1', taskId: 't1', tab: 'usage', instructionId: 'i1' },
    }),
    'surface.openPanel': () => ({ accepted: true }),
    'navigation.targets': () => ({ targets: {} }),
  };
  let push: ((instances: readonly { key: string; payload: unknown }[]) => void) | undefined;
  setTimeout(
    () =>
      push?.([{ key: 'turn:i1', payload: { sessionId: 's1', taskId: 't1', instructionId: 'i1' } }]),
    50,
  );
  return {
    call: async (capability: string, params: Record<string, unknown> = {}) =>
      platform[capability]?.(params) ?? {},
    callControl: async (method: string, params: Record<string, unknown> = {}) =>
      controls[method]?.(params),
    subscribe: () => () => undefined,
    report: async () => undefined,
    onInstances: (listener: (instances: readonly { key: string; payload: unknown }[]) => void) => {
      push = listener;
      return () => undefined;
    },
    close: () => undefined,
  } as unknown as PluginSurfaceClient;
}

const WIDTHS: Record<string, number> = {
  runs: 360,
  details: 720,
  turn: 640,
  grant: 760,
  identity: 760,
  directory: 280,
  settings: 640,
  center: 1080,
};

function Body(props: { readonly client: PluginSurfaceClient; readonly root: HTMLElement }) {
  const { client: c, root } = props;
  switch (view) {
    case 'center':
      return <RuntimesPage client={c} />;
    case 'details':
      return <TaskDetailsPanel client={c} />;
    case 'turn':
      return <TurnFooters client={c} root={root} />;
    case 'grant':
      return <GrantBand client={c} root={root} />;
    case 'identity':
      return <IdentityBand client={c} root={root} />;
    case 'directory':
      return <DirectoryPopover client={c} root={root} />;
    case 'settings':
      return <ConversationSettingsPane client={c} root={root} />;
    default:
      return <RunsSection client={c} root={root} />;
  }
}

const element = document.querySelector<HTMLElement>('#root')!;
paintSurfaceRoot(document.documentElement, { scheme });
document.body.style.margin = '0';
document.body.style.padding = '24px';
document.body.style.background = 'hsl(var(--background))';
element.style.width = `${String(narrow ? Math.min(342, WIDTHS[view] ?? 360) : (WIDTHS[view] ?? 360))}px`;
element.dataset['previewView'] = view;
createRoot(element).render(
  <ConfigProvider locale={zhCN} theme={antdTheme(scheme, 14)}>
    <Body client={client()} root={element} />
  </ConfigProvider>,
);
