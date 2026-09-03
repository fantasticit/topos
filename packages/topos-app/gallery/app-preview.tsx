import { createRoot } from 'react-dom/client';

import { App } from '@/App.js';
import { initialState, type AppState, type LaunchpadAsset } from '@/app-state.js';
import { applyFrame, emptyTranscript, type TranscriptState } from '@/transcript-model.js';
import type { LibraryRow, ListedModel, ListedWorkspace } from '@/live-state.js';
import type { ServerFrame } from '@topos/core/protocol';
import { EXPERTS, MARKDOWN_BODY, SKILLS } from './fixtures.js';
import 'antd/dist/reset.css';
import '@/tokens.css';
import '@/native-chrome.css';
import '@/markdown.css';
import '@/antd-button.css';

/**
 * **整壳预览**：用假数据把真实的 `App` 跑起来（侧栏、顶栏、转录、输入区、设置、
 * 选择器都是产品组件本身），好在浏览器里一次看全，而不必逐个组件截图。
 *
 * 不连宿主：`App` 在没有 `bridge` 时就只用传进来的这些 props——测试早就这么用了。
 */
const WORKSPACE = 'ws-demo';

function frame(seq: number, event: Record<string, unknown>): ServerFrame {
  return { v: 1, runId: 'r1', seq, ts: seq, kind: 'event', event } as never;
}

function transcript(): TranscriptState {
  const frames: readonly ServerFrame[] = [
    frame(1, {
      type: 'notice',
      code: 'REPLAY_USER',
      level: 'info',
      message: '把卡片过一遍，重点看空态。',
    }),
    frame(2, { type: 'message.delta', text: MARKDOWN_BODY.slice(0, 420), channel: 'answer' }),
    frame(3, { type: 'tool.started', callId: 'c1', name: 'Read' }),
    frame(4, {
      type: 'tool.progress',
      callId: 'c1',
      name: 'Read',
      text: '```ts\nexport const A = 1;\n```',
    }),
    frame(5, { type: 'tool.finished', callId: 'c1', name: 'Read' }),
    frame(6, {
      type: 'subagent.started',
      id: 'sa1',
      expert: 'researcher',
      task: '查清 antd 6 的 Alert 认哪个属性',
    }),
    frame(7, {
      type: 'work.delta',
      added: [
        { id: 'w1', title: '把九类行的渲染路径列成矩阵', status: 'in_progress', assignee: 'self' },
        { id: 'w2', title: '夜里跑一遍完整 e2e', status: 'in_progress', assignee: 'job' },
        {
          id: 'w3',
          title: '确认要不要删 workflow 分支',
          status: 'blocked',
          assignee: 'user',
          blocked: { kind: 'awaiting-user' },
        },
        { id: 'w4', title: '读一遍投影分支', status: 'done', assignee: 'self' },
      ],
    }),
    frame(8, { type: 'message.delta', text: '\n\n结论在上面那张表里。', channel: 'answer' }),
  ];
  return frames.reduce(applyFrame, emptyTranscript());
}

const ASSETS: readonly LaunchpadAsset[] = [
  ...EXPERTS.map((one) => ({
    kind: 'expert' as const,
    id: one.name,
    workspaceId: WORKSPACE,
    ...(one.description === undefined ? {} : { summary: one.description }),
  })),
  ...SKILLS.map((one) => ({
    kind: 'skill' as const,
    id: one.name,
    workspaceId: WORKSPACE,
    ...(one.description === undefined ? {} : { summary: one.description }),
  })),
];

const WORKSPACES: readonly ListedWorkspace[] = [
  { id: WORKSPACE, name: 'Topos 研发' },
  { id: 'ws-notes', name: '产品资料' },
];

const MODELS: readonly ListedModel[] = [
  {
    id: 'sonnet',
    channelId: 'anthropic',
    channelDisplayName: 'Anthropic 兼容渠道',
    displayName: 'Claude Sonnet',
    remoteModelId: 'claude-sonnet-5',
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    references: ['默认对话模型'],
  },
  {
    id: 'opus',
    channelId: 'anthropic',
    channelDisplayName: 'Anthropic 兼容渠道',
    displayName: 'Claude Opus',
    remoteModelId: 'claude-opus-5',
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    references: [],
  },
];

const LIBRARY: readonly LibraryRow[] = [
  {
    id: 'a1',
    name: 'review-transcript.md',
    kind: 'document',
    status: 'available',
    bytes: 8421,
    createdAt: 1,
    mediaType: 'text/markdown',
    sessionId: 's1',
  },
  {
    id: 'a2',
    name: 'cards-matrix.csv',
    kind: 'data',
    status: 'available',
    bytes: 1180,
    createdAt: 2,
    mediaType: 'text/csv',
    sessionId: 's1',
  },
];

function stateOf(): AppState {
  return {
    ...initialState(),
    route: 'transcript',
    workspaceId: WORKSPACE,
    currentSessionId: 's1',
    sessions: [
      {
        sessionId: 's1',
        workspaceId: WORKSPACE,
        phase: 'running',
        pendingRequests: [],
        preview: '把卡片过一遍',
      },
      {
        sessionId: 's2',
        workspaceId: WORKSPACE,
        phase: 'needs-input',
        pendingRequests: [],
        preview: '要不要删 workflow 分支',
      },
      {
        sessionId: 's3',
        workspaceId: WORKSPACE,
        phase: 'error',
        pendingRequests: [],
        preview: 'Windows 上命令工具起不来',
      },
      {
        sessionId: 's4',
        workspaceId: WORKSPACE,
        phase: 'idle',
        pendingRequests: [],
        preview: '内置资产扩一轮',
      },
    ],
  };
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <App
      initial={stateOf()}
      assets={ASSETS}
      workspaces={WORKSPACES}
      models={MODELS}
      currentModelId="sonnet"
      library={LIBRARY}
      transcript={transcript()}
    />,
  );
}
