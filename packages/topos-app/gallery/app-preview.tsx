import { createRoot } from 'react-dom/client';

import { App } from '@/app/App.js';
import { initialState, type AppState } from '@/app/composition/app-state.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { type LaunchpadAsset } from '@/features/skill-catalog/model/launchpad-asset.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/theme/tokens.css';
import '@/shared/ui/markdown.css';
import type { ServerFrame } from '@topos/core/protocol';
import 'antd/dist/reset.css';
import { conversationPreview } from './conversation-preview.js';
import { EXPERTS, MARKDOWN_BODY, SKILLS } from './fixtures.js';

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
/**
 * 一个「已经连上了」的替身。
 *
 * 预览页要的是**应用连上之后**的样子：侧栏有工作区、转录有内容、设置点得开。不给桥的话
 * `App` 会判定"还没连上过"，200 毫秒后拉下启动过渡页把整页盖掉（`use-delayed-flag.ts`
 * 的 `useStartupCurtain`）——那一屏本身没错，只是它说的"正在连接"对这一页不成立：这一页
 * 压根不打算连谁，它手里的数据是喂进来的。
 *
 * 它对每个方法都答一个空结果而不是抛错：首轮拉取（`bootstrapHost`）会问 `workspace.list`
 * 与 `model.list`，抛出去会在预览页上弹一条与预览无关的错误横幅。答空即可——真正要显示的
 * 那几样全部由上面的 props 喂。
 */
function previewBridge() {
  /*
   * 首轮拉取（`bootstrapHost`）问的就是这两条，而它们的答案决定了引导页判不判成
   * "还没配过"。答空的话预览页会被引导页盖住——那一屏本身没错，只是这一页要看的是
   * **配好之后**的样子。答案与下面喂给 `App` 的 props 取同一份常量，两处分开写迟早
   * 对不上，而对不上的形态正是"预览里在引导你配置一份已经配好的东西"。
   */
  const answers: Readonly<Record<string, unknown>> = {
    'workspace.list': WORKSPACES.map((one) => ({ id: one.id, name: one.name })),
    'model.list': {
      currentId: 'sonnet',
      // 渠道要给：模型那一页是按渠道分组的，空表下看到的只是一张空态卡片。
      channels: [
        {
          id: 'anthropic',
          displayName: 'Anthropic 兼容渠道',
          protocol: 'openai-compatible',
          baseUrl: 'http://127.0.0.1:8080/v1',
          auth: 'bearer',
          apiKeySet: true,
        },
      ],
      profiles: MODELS,
    },
    // 引导页的第三步判的是「怎么称呼你」，答不上来它就还会拦在预览前面。
    'desktop.settings': { displayName: '赵旭', rememberedWorkspaceId: WORKSPACE },
    'session.list': SESSIONS,
    'session.list-all': SESSIONS,
    'library.search-all': LIBRARY,
  };
  return {
    call: async (method: string) => answers[method],
    attach: () => undefined,
    subscribe: () => () => undefined,
    close: () => undefined,
    closed: new Promise<void>(() => undefined),
  };
}

const LIBRARY: readonly LibraryRow[] = [
  {
    id: 'a1',
    name: 'review-transcript.md',
    kind: 'document',
    status: 'available',
    bytes: 8421,
    createdAt: Date.UTC(2026, 8, 7, 9, 10),
    mediaType: 'text/markdown',
    sessionId: 's1',
    workspaceId: WORKSPACE,
  },
  {
    id: 'a2',
    name: 'cards-matrix.csv',
    kind: 'data',
    status: 'available',
    bytes: 1180,
    createdAt: Date.UTC(2026, 8, 7, 9, 12),
    mediaType: 'text/csv',
    sessionId: 's1',
    workspaceId: WORKSPACE,
  },
  {
    id: 'a3',
    name: '官网/index.html',
    kind: 'code',
    status: 'available',
    bytes: 14_302,
    createdAt: Date.UTC(2026, 8, 7, 9, 15),
    mediaType: 'text/html',
    sessionId: 's3',
    workspaceId: WORKSPACE,
  },
  {
    id: 'a4',
    name: '竞品截图.png',
    kind: 'image',
    status: 'available',
    bytes: 284_901,
    createdAt: Date.UTC(2026, 8, 6, 16, 30),
    mediaType: 'image/png',
    sessionId: 's5',
    workspaceId: 'ws-notes',
  },
  {
    id: 'a5',
    name: '季度规划.pptx',
    kind: 'document',
    status: 'available',
    bytes: 63_700,
    createdAt: Date.UTC(2026, 8, 6, 16, 35),
    mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    sessionId: 's5',
    workspaceId: 'ws-notes',
  },
];

const SESSIONS: AppState['sessions'] = [
  {
    sessionId: 's1',
    workspaceId: WORKSPACE,
    phase: 'running',
    pendingRequests: [],
    title: '把卡片过一遍',
  },
  {
    sessionId: 's2',
    workspaceId: WORKSPACE,
    phase: 'needs-input',
    pendingRequests: [],
    title: '要不要删 workflow 分支',
  },
  {
    sessionId: 's3',
    workspaceId: WORKSPACE,
    phase: 'error',
    pendingRequests: [],
    title: 'Windows 上命令工具起不来',
  },
  {
    sessionId: 's4',
    workspaceId: WORKSPACE,
    phase: 'idle',
    pendingRequests: [],
    title: '内置资产扩一轮',
  },
  {
    sessionId: 's5',
    workspaceId: 'ws-notes',
    phase: 'idle',
    pendingRequests: [],
    title: '整理竞品资料与季度规划',
  },
];

function stateOf(): AppState {
  return {
    ...initialState(),
    route: new URLSearchParams(location.search).has('library') ? 'library' : 'transcript',
    workspaceId: WORKSPACE,
    currentSessionId: 's1',
    sessions: SESSIONS,
  };
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <App
      bridge={previewBridge()}
      initial={{
        ...stateOf(),
        scheme: new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light',
      }}
      assets={ASSETS}
      workspaces={WORKSPACES}
      models={MODELS}
      currentModelId="sonnet"
      library={LIBRARY}
      transcript={
        new URLSearchParams(location.search).has('conversation')
          ? conversationPreview()
          : transcript()
      }
    />,
  );
}
