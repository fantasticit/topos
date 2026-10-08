import { createRoot } from 'react-dom/client';

import { App } from '@/app/App.js';
import { initialState, type AppState } from '@/app/composition/app-state.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { type LaunchpadAsset } from '@/features/launchpad/model/launchpad-asset.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/ui/markdown.css';
import type { ServerFrame } from '@topos/core/protocol';
import 'antd/dist/reset.css';
import { conversationPreview } from './conversation-preview.js';
import { EXPERTS, MARKDOWN_BODY, SKILLS } from './fixtures.js';
import { PREVIEW_PETS } from './preview-pets.js';
import { createPreviewPluginFixture } from './preview-plugin-dispatch.js';
import { withInspectorSections } from './inspector-section-preview.js';
import { unknownAgentEvent } from '@topos/core/protocol';
import { WORK_DELTA_EVENT } from '@topos/plugin-work/wire';

/**
 * **整壳预览**：用假数据把真实的 `App` 跑起来（侧栏、顶栏、转录、输入区、设置、
 * 选择器都是产品组件本身），好在浏览器里一次看全，而不必逐个组件截图。
 *
 * 不连宿主：`App` 在没有 `bridge` 时就只用传进来的这些 props——测试早就这么用了。
 */
const WORKSPACE = 'ws-demo';

/**
 * 一张 2×2 的 PNG 与一段 Markdown，两者都写成 base64 常量。
 *
 * **不往仓里塞二进制，也不联网**：这一页要的只是"取件口答得上来"，图本身长什么样
 * 与它要演的那几件事（棚子排几格、卡片右侧那枚图标在哪条中线上）毫无关系。
 */
const PREVIEW_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAACZgbYnAAAAFklEQVQIHWNkYGD4z8DAwMgABYNHAAAeagIDG3H0gAAAAABJRU5ErkJggg==';
const PREVIEW_MD = 'IyDku4rml6Xpl7LnrJQKCuS4gOihjOato+aWh+OAgg==';
const CONTEXT_USAGE = {
  estimatedTokens: 58_000,
  limitTokens: 200_000,
  limitSource: 'configured',
  unsizedBlobs: 0,
  parts: [
    { kind: 'system', estimatedTokens: 12_000 },
    { kind: 'conversation', estimatedTokens: 34_000 },
    { kind: 'tools', estimatedTokens: 8000 },
    { kind: 'injected', estimatedTokens: 4000 },
  ],
};

/** `?team=1`：这一段带着一个团，右侧换成团队活动面板。 */
const TEAM_MODE = new URLSearchParams(location.search).get('team') === '1';

function frame(seq: number, event: object): ServerFrame {
  return { v: 2, runId: 'r1', seq, ts: seq, kind: 'event', event } as never;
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
    frame(
      7,
      unknownAgentEvent(WORK_DELTA_EVENT, {
        type: WORK_DELTA_EVENT,
        added: [
          {
            id: 'w1',
            title: '把各类行的渲染路径列成矩阵',
            status: 'in_progress',
            assignee: 'self',
          },
          { id: 'w2', title: '夜里跑一遍完整 e2e', status: 'in_progress', assignee: 'job' },
          {
            id: 'w3',
            title: '确认要不要补 replay 接线',
            status: 'blocked',
            assignee: 'user',
            blocked: { kind: 'awaiting-user' },
          },
          { id: 'w4', title: '读一遍投影分支', status: 'done', assignee: 'self' },
        ],
      }),
    ),
    frame(8, { type: 'message.delta', text: '\n\n结论在上面那张表里。', channel: 'answer' }),
    /*
     * **三件产物：两份不同类型的文件、一张图。**
     *
     * 这一段此前没有，于是这一页演不出产物卡与图片棚——而那两样恰恰是转录里
     * 唯一带"右侧预览"入口的行。少了它们，输入坞与预览列的分栏、卡片右侧那枚
     * 图标的对齐、图片灯箱的工具条，在验收台上一个都看不见。
     */
    frame(9, {
      type: 'artifact.published',
      artifact: {
        id: 'p1',
        name: '2026-第三季度经营复盘与下一阶段行动方案.pptx',
        bytes: 2_416_000,
      },
    }),
    frame(10, {
      type: 'artifact.published',
      artifact: { id: 'p2', name: '项目交付验收记录.pdf', bytes: 842_000 },
    }),
    frame(11, {
      type: 'artifact.published',
      artifact: { id: 'p3', name: '界面验收截图.png', bytes: 23_456 },
    }),
    frame(12, {
      type: 'tool.started',
      callId: 'inspect-1',
      name: 'Inspect',
      input: { name: 'impeccable' },
    }),
    frame(13, { type: 'tool.finished', callId: 'inspect-1', name: 'Inspect' }),
    frame(14, {
      type: 'tool.started',
      callId: 'remote-1',
      name: 'remote__workspace__read_file',
      input: { path: 'src/app.tsx' },
    }),
    frame(15, {
      type: 'tool.finished',
      callId: 'remote-1',
      name: 'remote__workspace__read_file',
    }),
  ];
  return frames.reduce(applyFrame, emptyTranscript());
}

/**
 * **一段带着团队的转录**（`?team=1`）。
 *
 * 这一档存在的理由只有一条：团队活动面板**没有别的地方能量**。它是绝对定位在
 * `.stage` 上的一层，宽高、折叠、徽章展开全部由那条真实的容器链决定——照着它复刻一个
 * 壳子出来量，量到的是复刻件的毛病。这一页跑的是真的 `App`，那条链因此是真的。
 */
const TEAM_ID = 'research-team';

const TEAM_LISTING = {
  id: TEAM_ID,
  lead: 'chief-editor',
  displayName: 'A股研究团队',
  members: [
    { id: 'chief-editor', name: '古见远', profession: '主理人', role: 'leader' },
    { id: 'macro', name: '洪远见', profession: '宏观策略师', role: 'member' },
    { id: 'market', name: '潘明哲', profession: '市场解读师', role: 'member' },
    { id: 'single', name: '颜一深', profession: '个股研究员', role: 'member' },
    { id: 'quant', name: '曾数理', profession: '量化研究员', role: 'member' },
    { id: 'risk', name: '钟守正', profession: '风险审查员', role: 'member' },
    { id: 'writer', name: '苏落笔', profession: '研报撰稿人', role: 'member' },
  ],
  source: 'team-md',
};

function teamTranscript(): TranscriptState {
  const frames: readonly ServerFrame[] = [
    frame(1, { type: 'message.delta', text: MARKDOWN_BODY.slice(0, 900), channel: 'answer' }),
    frame(
      2,
      unknownAgentEvent(WORK_DELTA_EVENT, {
        type: WORK_DELTA_EVENT,
        reset: true,
        added: [
          { id: 't1', title: '梳理本周宏观数据', status: 'done', assignee: { ref: 'macro' } },
          { id: 't2', title: '解读今日盘面', status: 'in_progress', assignee: { ref: 'market' } },
          { id: 't3', title: '筛选重点个股', status: 'todo', assignee: { ref: 'single' } },
        ],
      }),
    ),
    frame(3, { type: 'message.delta', text: '\n\n上面三项已经分派下去。', channel: 'answer' }),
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
    kind: 'expert' as const,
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
  const plugins = createPreviewPluginFixture({
    pets: PREVIEW_PETS,
    search: hereRows(),
    searchAll: LIBRARY,
    retrieve: { mediaType: 'text/markdown', bytes: PREVIEW_MD },
    thumbnail: { state: 'ready', mediaType: 'image/png', bytes: PREVIEW_PNG },
    contextUsage: CONTEXT_USAGE,
  });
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
    'plugin.list': plugins.catalog,
    /*
     * **任务与产物也要答。** 连上之后界面用的是 live 那一份，答不上来它就是空表——
     * 侧栏写着「任务 (0)」、命令面板搜什么都搜不到，而这一页要看的恰恰是**有东西**
     * 时的样子。与下面喂给 `App` 的 props 取同一份常量，同 `workspace.list` 一条理由。
     *
     * **四条都要答**：面板缺省问当前工作区那两条（`session.list` / `library.search`），
     * 扩大范围后问跨工作区那两条（`-all`）——少答一条，那一档在这一页上就是空的。
     *
     * **两条产物方法答的形状不一样**，见 `hereRows`：拿同一份常量答两条，这一页就演不出
     * 界面"给单空间那档的行盖出处"那一步，还会让一件文件在两份清单里长得不一样。
     */
    /*
     * **插件页此前在这一页上是一张空表。** 不答 `capability.list` 的后果不是"少一块
     * 数据"，而是整屏只剩一个标题与一行说明——那一页的所有取舍（卡片的底、网格的
     * 疏密、开关那一排）在验收台上一个都看不见，只能回到真机截图去判。
     * 卡片是这一页的主体，主体演不出来的验收台不算验收台。
     */
    /*
     * **取件口那两条也要答**：缩略图答不上来，图片产物会退回内嵌文件行（那是刻意的
     * 降级，但这一页要看的是接上之后的样子）；原件答不上来，卡片展开是一片骨架。
     */
    'capability.list': CAPABILITIES,
    'session.list': SESSIONS,
    'session.list-all': SESSIONS,
    'library.search': hereRows(),
    'library.search-all': LIBRARY,
    'workspace.browser.list': {
      entries: [
        { name: 'src', path: 'src', kind: 'directory' },
        { name: 'README.md', path: 'README.md', kind: 'file' },
      ],
      nextOffset: null,
    },
    'workspace.browser.read': {
      name: 'README.md',
      mediaType: 'text/markdown',
      bytes: PREVIEW_MD,
      revision: 'gallery-file-v1',
    },
    'workspace.browser.revision': 'gallery-file-v1',
    /* `?team=1` 才把这一段说成"带着团队"，别的档照旧走通用活动面板。 */
    'summon.list': { experts: [], teams: [TEAM_LISTING] },
    'summon.current': TEAM_MODE ? { summoned: { kind: 'team', id: TEAM_ID } } : { summoned: null },
    'team.blackboard.read': {
      topics: ['t2'],
      cursor: {},
      entries: [{ seq: 1, by: 'market', topic: 't2', content: '盘面摘要', at: 1 }],
    },
  };
  return {
    call: async (method: string, params?: unknown) => {
      if (method === 'plugin.call') {
        return plugins.call(params);
      }
      if (method === 'workspace.browser.list') {
        const path = (params as { path?: string } | undefined)?.path ?? '';
        if (path === 'src') {
          return {
            entries: [
              { name: 'app', path: 'src/app', kind: 'directory' },
              { name: 'features', path: 'src/features', kind: 'directory' },
              { name: 'shared', path: 'src/shared', kind: 'directory' },
            ],
            nextOffset: null,
          };
        }
        if (path !== '') {
          return { entries: [], nextOffset: null };
        }
      }
      return answers[method];
    },
    attach: () => undefined,
    subscribe: () => () => undefined,
    close: () => undefined,
    closed: new Promise<void>(() => undefined),
  };
}

/**
 * 当前工作区那一档（`library.search`）按 Artifact owner 的 control 契约答**不带
 * `workspaceId`**的行；跨空间那一档（`library.search-all`）逐行写出处。照着这个形状答，
 * 界面那一步“自己把出处盖上”才演得到。
 */
function hereRows(): readonly LibraryRow[] {
  return LIBRARY.filter((row) => row.workspaceId === WORKSPACE).map(
    ({ workspaceId: _workspaceId, ...rest }) => rest,
  );
}

/*
 * 喂给插件页的那张表。**四种状态各来一行**，因为这一页要验的正是它们长得分不分得开：
 * 普通可拨的、被地基带着关的（`blockedBy`）、钉死的（`pinned`）、开着但还差配置的
 * （`needsConfig` + `models`）。全给成"已启用、可停用"那一种，卡片上那一排就永远
 * 只演得出一个形态。
 */
const CAPABILITIES: readonly CapabilityRow[] = [
  {
    id: 'fixture-foundation',
    packageName: '@fixture/plugin-foundation',
    enabled: true,
    selfEnabled: true,
  },
  { id: 'subagent', packageName: '@topos/plugin-subagent', enabled: true, selfEnabled: true },
  { id: 'team', packageName: '@topos/plugin-team', enabled: true, selfEnabled: true },
  {
    id: 'fixture-planner',
    packageName: '@fixture/plugin-planner',
    title: '任务规划',
    description: '为当前任务提供结构化规划能力。',
    enabled: true,
    selfEnabled: true,
  },
  {
    id: 'fixture-pinned',
    packageName: '@fixture/plugin-pinned',
    enabled: true,
    selfEnabled: true,
    pinned: '桌面客户端的核心能力之一：停用后，模型将无法记住此前对话中确认过的事实。',
  },
  { id: 'fixture-budget', packageName: '@fixture/budget', enabled: true, selfEnabled: true },
  { id: 'artifact', packageName: '@topos/plugin-artifact', enabled: true, selfEnabled: true },
  { id: 'fixture', packageName: '@fixture/catalog', enabled: true, selfEnabled: true },
  {
    id: 'extension-reader',
    packageName: '@fixture/extension-reader',
    enabled: true,
    selfEnabled: true,
  },
  {
    id: 'document-reader',
    packageName: '@acme/plugin-document-reader',
    enabled: true,
    selfEnabled: true,
    needsConfig: '尚未指定文档读取模型，因此扩展工具暂不可用。',
    models: [
      {
        key: 'acme.document-reader',
        label: '文档读取模型',
        hint: '需要支持文档所需的输入模态',
        requirements: { anyOf: [{ purpose: 'chat', inputModalities: ['image'] }] },
        profileId: null,
      },
    ],
  },
  {
    id: 'fixture-theme-provider',
    packageName: '@fixture/theme-provider',
    enabled: false,
    selfEnabled: true,
    blockedBy: 'artifact',
  },
];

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
    // 中文名：用来看命中高亮在非 ASCII 上的样子。
    id: 'a6',
    name: '卡片渲染核对表.md',
    kind: 'document',
    status: 'available',
    bytes: 2048,
    createdAt: Date.UTC(2026, 8, 7, 9, 8),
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

/**
 * 五条任务、四种状态，第五条在另一个工作区。
 *
 * **带上时刻**：列表按时刻排、面板按标题匹配，缺了 `createdAt` 侧栏与命令面板都排不出
 * 稳定顺序。**留着 `ws-notes` 那一条**：工作区分组与"跨工作区"那一档要看的就是它。
 */
const SESSIONS: AppState['sessions'] = [
  {
    sessionId: 's1',
    workspaceId: WORKSPACE,
    phase: 'running',
    pendingRequests: [],
    title: '把卡片过一遍，重点看空态',
    createdAt: Date.parse('2026-09-08T09:41:00+08:00'),
  },
  {
    sessionId: 's2',
    workspaceId: WORKSPACE,
    phase: 'needs-input',
    pendingRequests: [],
    title: '要不要补 replay 接线',
    createdAt: Date.parse('2026-09-07T20:58:00+08:00'),
  },
  {
    sessionId: 's3',
    workspaceId: WORKSPACE,
    phase: 'error',
    pendingRequests: [],
    title: 'Windows 上命令工具起不来',
    createdAt: Date.parse('2026-09-05T17:20:00+08:00'),
  },
  {
    sessionId: 's4',
    workspaceId: WORKSPACE,
    phase: 'idle',
    pendingRequests: [],
    title: '内置资产扩一轮',
    createdAt: Date.parse('2026-09-02T15:33:00+08:00'),
  },
  {
    sessionId: 's5',
    workspaceId: 'ws-notes',
    phase: 'idle',
    pendingRequests: [],
    title: '整理竞品资料与季度规划',
    createdAt: Date.parse('2026-09-01T11:05:00+08:00'),
  },
];

function stateOf(): AppState {
  const params = new URLSearchParams(location.search);
  let route: AppState['route'] = 'transcript';
  if (params.has('library')) {
    route = 'library';
  } else if (params.has('launchpad')) {
    route = 'launchpad';
  } else if (params.get('route') !== null) {
    // `?route=` 直接指一屏：管理页与插件页都靠它，不必为每一屏各加一个开关参数。
    route = params.get('route') as AppState['route'];
  }

  return {
    ...initialState(),
    route,
    workspaceId: WORKSPACE,
    currentSessionId: route === 'launchpad' ? null : 's1',
    sessions: SESSIONS,
  };
}

/** 这一页演哪一段：带团队的、长对话的、还是那段卡片全家福。 */
function previewTranscript(): TranscriptState {
  if (TEAM_MODE) {
    return teamTranscript();
  }
  return new URLSearchParams(location.search).has('conversation')
    ? conversationPreview()
    : transcript();
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <App
      bridge={withInspectorSections(previewBridge())}
      initial={{
        ...stateOf(),
        scheme: new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light',
      }}
      assets={ASSETS}
      workspaces={WORKSPACES}
      models={MODELS}
      currentModelId="sonnet"
      library={LIBRARY}
      transcript={previewTranscript()}
    />,
  );
}
