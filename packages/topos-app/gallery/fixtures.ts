import type { UiSession } from '@/app-state.js';
import type { LibraryRow, ListedAsset, PluginRow } from '@/live-state.js';
import type { GuiRow, GuiRowKind } from '@/transcript-model.js';

/** 造一行。默认已定稿——转录里绝大多数行都是历史。 */
export function row(kind: GuiRowKind, over: Partial<GuiRow> & { id: string }): GuiRow {
  return { kind, frozen: true, seq: 1, ...over };
}

export function sessionOf(over: Partial<UiSession> = {}): UiSession {
  return {
    sessionId: 'ses-demo',
    workspaceId: 'ws-demo',
    phase: 'idle',
    pendingRequests: [],
    requestOutcomes: {},
    ...over,
  };
}

/** `pendingRequests` 只被读出 `id`（`AppTranscript`），请求体在这份总览里不参与渲染。 */
export function pendingOf(ids: readonly string[]): UiSession['pendingRequests'] {
  return ids.map((id) => ({
    id,
    request: { type: 'input', prompt: '' },
  })) as UiSession['pendingRequests'];
}

export const MARKDOWN_BODY = `我把转录渲染层过了一遍，**三处**和设计文档对不上。

## 结论

1. \`workflow\` 这一类行**全仓没有产生点**——类型、渲染分支、删除逻辑都在，就是没人造它。
2. 工具行不带 \`status\`，于是「运行中」只对子代理与任务项生效。
3. 提示合并只发生在**连续**的同码行之间，中间夹一段正文就会重新计数。

| 行类型 | 产生点 | 渲染 |
| --- | --- | --- |
| \`tool\` | \`upsertTool\` | ProcessCard |
| \`subagent\` | \`applySubagent\` | ProcessCard |
| \`workflow\` | 无 | ProcessCard |

\`\`\`ts
// 判据是行，不是相位：子代理跑在别处，父运行早早就收尾了。
export function subagentFlying(rows: readonly GuiRow[]): boolean {
  return rows.some((row) => row.kind === 'subagent' && row.status === 'running');
}
\`\`\`

\`\`\`bash
$ pnpm -C packages/topos-app test --run transcript
 ✓ test/transcript-code.test.tsx (3 tests) 88ms
\`\`\`

\`\`\`json
{ "kind": "subagent", "status": "running", "expert": "researcher" }
\`\`\`

一帧从服务端到卡片要过这几跳：

\`\`\`mermaid
flowchart LR
  A[ServerFrame] --> B[applyFrame]
  B --> C{kind?}
  C -->|event| D[applyEvent]
  C -->|request| E[requestRowOf]
  D --> F[GuiRow]
  E --> F
  F --> G[surfaceRows 过滤]
  G --> H[groupTurns 归组]
  H --> I[ProcessCard / RequestCard / TaskListCard]
\`\`\`

时序上，一次审批是这样卡住的：

\`\`\`mermaid
sequenceDiagram
  participant M as 模型
  participant K as 内核
  participant U as 用户
  M->>K: Bash（要出网）
  K-->>M: 拦截，等审批
  K->>U: 权限请求
  U-->>K: 拒绝
  K-->>M: rejected
\`\`\`

> 「模型可见即已记录」：凡是进入模型请求的东西，都必须能从会话日志重建。

细则见 \`openspec/changes/topos-core-foundation/design.md\`。`;

export const THINK_BODY = `用户要的是"所有消息卡片"，那就得先把行的种类数清楚：\`text\` / \`think\` / \`tool\` / \`task\` / \`subagent\` / \`workflow\` / \`request\` / \`notice\` / \`unknown\`，九类。

但九类不等于九张卡：\`task\` 会被 \`groupTasks\` 收成一张清单卡，\`request\` 有挂在工具行下和独立成行两种位置，\`notice\` 按级别分块与行两种形态。真正要审查的是这些**组合**。`;

export const BASH_OUTPUT = `$ pnpm -C packages/topos-app test
 RUN  v2.1.9 /Users/dev/topos/packages/topos-app

 ✓ test/transcript-model.test.ts (24 tests) 41ms
 ✓ test/AppTranscript.test.tsx (18 tests) 512ms
 ❯ test/ProcessCard.test.tsx (11 tests | 1 failed) 233ms
   × 没有输出的工具不摆展开箭头
     → expected null not to be null

 Test Files  1 failed | 2 passed (3)
      Tests  1 failed | 53 passed (54)`;

export const GREP_OUTPUT = `src/transcript-model.ts:9:  'text' | 'think' | 'tool' | 'task' | 'subagent' | 'workflow' | ...
src/transcript-model.ts:429:    .filter((row) => row.kind !== 'workflow')
src/ProcessCard.tsx:97:  if (row.kind === 'workflow') {`;

export const READ_OUTPUT = `\`\`\`ts
export function defaultOpenOf(row: {
  readonly frozen: boolean;
  readonly status?: string | undefined;
}): boolean {
  return !(row.frozen || isDoneStatus(row.status));
}
\`\`\``;

export const SUBAGENT_REPORT = `审完了。**转录层没有致命缺陷**，但有两笔欠账值得记：

- \`workflow\` 行无产生点，那条渲染分支从来没被执行过；
- 产物卡只挂在**最后一个**助手块上，中途产出的文件在历史里看不见。

详细清单落在 \`review-transcript.md\`。`;

export const EXPERTS: readonly ListedAsset[] = [
  {
    name: 'researcher',
    description:
      '调研员：把一个模糊问题查清楚，交回一个带依据、分得清事实与推断的结论。只读，不改动任何文件。',
  },
  {
    name: 'planner',
    description:
      '拆解员：把一个大而模糊的目标拆成每项都有验收标准的工作项，标出真实依赖与必经项。只读。',
  },
  {
    name: 'reviewer',
    description:
      '审阅员：按给定判据逐条核对一份产出，分「错 / 缺 / 可改进」三类报回，每条带失败场景。只读，不代改。',
  },
  {
    name: 'fact-checker',
    description:
      '核查员：逐条核实数字、时间、专名与引文，给出证实 / 证伪 / 存疑三种结论之一并附来源。只读。',
  },
  {
    name: 'writer',
    description: '撰稿员：把已经想清楚的结论写成给特定受众看的成品，并落到文件里。可写工作区。',
  },
  {
    name: 'debugger',
    description:
      '排障员：定位一个还没搞清原因的故障。先造一个跑得快、结果确定的判定回路，再列 3–5 条可证伪的假设逐条验。只读，不代修。',
  },
  {
    name: 'implementer',
    description:
      '实施员：把一件已经想清楚的改动做出来。先红后绿，改完接上真实调用者，跑全量测试并把输出贴回来。可写工作区。',
  },
  {
    name: 'explorer',
    description: '勘察员：摸清一份陌生代码或系统，交回主数据流、接缝清单与风险清单。只读。',
  },
  {
    name: 'sre-oncall',
    description: '用户自己写的专家：认不出来，因此原样显示标识、按名字定色、给一个通用图标。',
  },
];

export const SKILLS: readonly ListedAsset[] = [
  {
    name: 'diagnosis',
    description: '定位一个还没搞清楚原因的故障。没找到根因之前不许提修复方案。',
  },
  {
    name: 'test-driven',
    description: '用测试驱动一次实现或一次修复。先红后绿，没接上调用者不算完成。',
  },
  { name: 'grill-me', description: '把一个方案逼问到没有暗处：决策树 + 按轮次问，事实自己查。' },
  { name: 'recon', description: '摸清一份陌生代码 / 陌生系统，画出边界与数据流。' },
  { name: 'handoff', description: '把当前这段工作交给下一个人接着干，落成一份文件。' },
  {
    name: 'skill-vetting',
    description: '装一份来路不明的技能之前先审它——正文会直接进模型的指令流。',
  },
  {
    name: 'skill-authoring',
    description: '写一份新技能，或修一份没被装载 / 装了没用的技能。',
  },
  { name: 'tmux', description: '驾驭一个需要交互的终端程序：REPL、安装器、调试器。' },
  { name: 'plain-writing', description: '把一段读起来像机器写的文字改成人写的。' },
  {
    name: 'fireworks-tech-graph',
    description: '把一句描述变成经过几何校验的 SVG 架构图 / 时序图 / 流程图，可导出 PNG 与 GIF。',
  },
  { name: 'research', description: '把一个模糊问题查清楚并给出有依据的结论。' },
  { name: 'no-desc-skill' },
];

export const WORKFLOWS: readonly ListedAsset[] = [
  { name: 'release-check' },
  { name: 'nightly-audit' },
  { name: 'broken-template' },
];

export const PLUGINS: readonly PluginRow[] = [
  {
    id: '@topos/plugin-vision',
    name: '视觉识别',
    description: '把工作区里的图片交给你自己配置的视觉模型，回一段文字。用户上传的截图也走它。',
    capabilities: ['workspace-read', 'network'],
    tools: ['image_describe'],
    enabled: false,
    bundled: true,
  },
  {
    id: '@topos/plugin-sql',
    name: '数据库查询',
    description: '连一个只读副本，把自然语言问题翻成 SQL 跑一遍，回表格。',
    capabilities: ['network', 'subprocess', 'ask-user'],
    tools: ['sql_query', 'sql_schema'],
    enabled: true,
  },
  {
    id: '@topos/plugin-notes',
    name: '笔记同步',
    description: '把产物同步到本地笔记目录。只碰工作区里的文件。',
    capabilities: ['workspace-read', 'workspace-write'],
    tools: ['notes_sync'],
    enabled: false,
  },
  {
    id: '@topos/plugin-broken',
    name: '坏掉的那个',
    enabled: false,
    error: 'manifest.json: 第 12 行不是合法 JSON',
  },
];

export const LIBRARY: readonly LibraryRow[] = [
  {
    id: 'art-1',
    name: 'review-transcript.md',
    kind: 'document',
    status: 'available',
    bytes: 8421,
    createdAt: 0,
    mediaType: 'text/markdown',
    sessionId: 'ses-demo',
  },
  {
    id: 'art-2',
    name: 'cards-matrix.csv',
    kind: 'data',
    status: 'available',
    bytes: 1180,
    createdAt: 0,
    mediaType: 'text/csv',
    sessionId: 'ses-demo',
  },
];

export const BOARD = {
  topics: ['转录渲染', '协议次版本', '窗口与分页'],
  entries: [
    {
      seq: 3,
      by: 'reviewer',
      topic: '转录渲染',
      content:
        'workflow 行没有产生点：类型、渲染分支、删除逻辑齐全，唯独没有人造它。建议要么补投影，要么把分支删掉。',
      at: 1_755_400_000_000,
    },
    {
      seq: 2,
      by: 'fact-checker',
      topic: '协议次版本',
      content: 'tool.pending 是次版本 11 加的，老宿主收到会走逃生舱——不必为它抬主版本。',
      at: 1_755_399_000_000,
    },
    {
      seq: 1,
      by: 'sre-oncall',
      topic: '窗口与分页',
      content: 'TRANSCRIPT_WINDOW = 400 是渲染成本上限，不是历史深度。要往回翻得做分页。',
      at: 1_755_398_000_000,
    },
  ],
};

/** 派出去的专家：`team-experts.ts` 从子代理行取出来的那份。 */
export const DISPATCHED = [
  {
    id: 'sa-1',
    expert: 'researcher',
    task: '查清 antd 6 的 Alert 到底认哪个属性',
    status: 'running',
  },
  { id: 'sa-2', expert: 'debugger', task: '定位色带在圆角处露白的根因', status: 'running' },
  { id: 'sa-3', expert: 'implementer', task: '把色带从伪元素改成左边框', status: 'completed' },
  { id: 'sa-4', expert: 'explorer', task: '摸清 tokens.css 到组件的色调链路', status: 'completed' },
  { id: 'sa-5', expert: 'planner', task: '把卡片美化拆成可验收的工作项', status: 'running' },
  { id: 'sa-6', expert: 'sre-oncall', task: '认不出的专家：原样显示标识', status: 'failed' },
];
