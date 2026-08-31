import type { UiSession } from '@/app-state.js';
import type { ListedAsset } from '@/live-state.js';
import { applyFrame, emptyTranscript, type GuiRow, type GuiRowKind } from '@/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

/** 造一行。默认已定稿——转录里绝大多数行都是历史。 */
export function row(
  kind: GuiRowKind | 'task' | 'subagent' | 'workflow',
  over: Partial<GuiRow> & {
    id: string;
    focused?: boolean;
    blockedKind?: string;
    assignee?: string;
    parentId?: string;
    locator?: string;
  },
): GuiRow {
  if (kind !== 'task' && kind !== 'subagent' && kind !== 'workflow') {
    return { kind, frozen: true, seq: 1, ...over };
  }
  const events: Record<string, unknown>[] =
    kind === 'subagent'
      ? [
          {
            type: 'subagent.started',
            id: over.id,
            expert: over.name,
            task: over.preview,
            parentId: over.parentId,
          },
          {
            type: 'subagent.report',
            id: over.id,
            status: over.status,
            summary: over.preview,
            locator: over.locator,
          },
        ]
      : [
          {
            type: 'work.delta',
            added: [
              {
                id: over.id,
                title: over.preview ?? '',
                status: over.status,
                assignee: over.assignee ?? 'self',
                blocked: { kind: over.blockedKind },
              },
            ],
          },
        ];
  if (over.focused === true) {
    events.push({ type: 'work.focus', id: over.id });
  }
  const state = events.reduce(
    (state, event, seq) =>
      applyFrame(state, {
        kind: 'event',
        v: 1,
        seq,
        ts: seq,
        runId: 'gallery',
        event,
      } as unknown as ServerFrame),
    emptyTranscript(),
  );
  const projected = state.rows[0];
  if (projected === undefined) {
    throw new Error('画廊协议事件没有产生插件行');
  }
  return projected;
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

export const LIBRARY = [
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

/**
 * 一次派活的账：**成员行 + 黑板**。留言的主题就是那条工作项的标识
 * （`composition/member.ts` 的 `postToBoard`），界面按它把结论归到写下它的那位名下。
 */
export const MEMBER_ROWS = [
  {
    id: 'member::阿岚::wi-a1',
    kind: 'member' as const,
    seq: 1,
    frozen: false,
    name: '阿岚',
    expert: 'researcher',
    preview: '查清 antd 6 的 Alert 到底认哪个属性',
    status: 'running',
  },
  {
    id: 'member::小满::wi-a2',
    kind: 'member' as const,
    seq: 2,
    frozen: false,
    name: '小满',
    expert: 'debugger',
    preview: '定位色带在圆角处露白的根因',
    status: 'running',
  },
  {
    id: 'member::老周::wi-a3',
    kind: 'member' as const,
    seq: 3,
    frozen: true,
    name: '老周',
    expert: 'implementer',
    preview: '把色带从伪元素改成左边框',
    status: 'completed',
  },
  {
    id: 'member::值班::wi-a4',
    kind: 'member' as const,
    seq: 4,
    frozen: true,
    name: '值班',
    // 认不出的专家：原样显示标识，不吞掉也不编一个名字。
    expert: 'sre-oncall',
    preview: '值班记录对不上，端点连不通',
    status: 'failed',
  },
];

export const BOARD = {
  topics: ['wi-a3', 'wi-a4'],
  entries: [
    {
      seq: 1,
      by: '老周',
      topic: 'wi-a3',
      content: '色带改成左边框之后圆角两头不再露白；伪元素那版是直条，包不住圆角。',
      at: 1_755_398_000_000,
    },
    {
      seq: 2,
      by: '值班',
      topic: 'wi-a4',
      content: '端点连不上，三次重试都超时。\n\n（未正常收尾：MODEL_TIMEOUT）',
      at: 1_755_399_000_000,
    },
  ],
};
