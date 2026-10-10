/**
 * **团队名册卡的实机预览**：一位成员在转录里只画一次（`design.md` D10 ～ D14）。
 *
 * 走的是 app 里那个 `TranscriptPane`，不是复刻件——初稿那份 HTML 只能说明"想画成
 * 什么样"，这一页说明"真的画成了什么样"，两者不许互相冒充
 * （`rules/ux-design-workflow.md` 的对照验收）。
 *
 * 三档一屏看全：跑着的那位（导轨在滚）、收场的那位（结论 + 导轨并排）、跑砸的那位
 * （收场原因排在最前）。亮暗两档在页面的 `data-scheme` 上切，与产品里同一条路径。
 */
import { memberWire } from '../test/fixtures/member-wire.js';
import { createRoot } from 'react-dom/client';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type { TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import {
  TranscriptPane,
  type ExternalExecutionLookup,
} from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { ServerFrame } from '@topos/core/protocol';

import { ConfigProvider } from 'antd';

import { antdTheme } from '@/shared/theme/antd-theme.js';

import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';
/*
 * **`ui-material.css` 必须引**（与 `automation-preview.tsx` 同一条理由）。
 *
 * 它只由 `src/main.tsx` 引，于是不引它的预览页**量到的样式与真实应用不一样**——
 * 而这一页存在的全部意义就是"真的画成了什么样"。少引一份样式表，它就只是在骗自己。
 * 这一页此前就漏了它，光晕与折叠这两件事都在这页上验，验错了不会有任何一处报错。
 */
import '@/shared/theme/ui-material.css';

const PROJECT = '/work/demo-repo';

const ASSIGNMENT = [
  '查清 PR294 的事实面貌：要解决什么问题、改了什么、当前状态',
  '',
  '1. 它要解决什么问题（引用 PR 描述 / issue 原话，原样保留）；',
  '2. 它实际改了哪些文件、哪些函数；',
  '3. 当前状态：开着、合了、还是关了；',
  '4. 复现与验证素材：仓库里有没有对应的测试用例。',
].join('\n');

const REVIEW_ASSIGNMENT = '从代码侧定位 pptx 导入导出问题的根因与修复面';

function frame(runId: string, seq: number, event: Record<string, unknown>): ServerFrame {
  return { v: 2, runId, seq, ts: seq, kind: 'event', event: memberWire(event) } as never;
}

/** 成员执行那一侧发的一条具名消息（成员与 `@` 走的是同一种帧）。 */
function said(runId: string, seq: number, id: string, agent: string, text: string): ServerFrame {
  return frame(runId, seq, {
    type: '$unknown',
    unknownType: 'topos.external-agent.message',
    payload: {
      type: 'topos.external-agent.message',
      messageId: `${runId}:${id}`,
      agent,
      text,
      done: true,
      replace: true,
    },
  });
}

const FRAMES: readonly ServerFrame[] = [
  frame('leader', 1, {
    type: 'message.delta',
    channel: 'answer',
    text: '这件事拆成两条线同时办：一条查事实，一条从代码侧判修复面。',
  }),
  frame('leader', 2, {
    type: 'member.started',
    member: 'Claude Code',
    workItemId: 'wi-1391874d',
    expert: 'local-claude-code',
    task: ASSIGNMENT,
    execution: { kind: 'local-cli', provider: 'claude-code' },
  }),
  frame('leader', 3, {
    type: 'member.started',
    member: '复核',
    workItemId: 'wi-77ab04',
    expert: 'local-codex',
    task: REVIEW_ASSIGNMENT,
    execution: { kind: 'local-cli', provider: 'codex' },
  }),
  frame('leader', 4, {
    type: 'member.started',
    member: '勘察',
    workItemId: 'wi-2c1f',
    expert: 'local-codex',
    task: '把两条线索交叉验证一遍',
    execution: { kind: 'local-cli', provider: 'codex' },
  }),
  said('m1', 1, 'a', 'Claude Code', '我先定位 nslide 仓库，再收集 PR294 的事实。'),
  said('m1', 2, 'b', 'Claude Code', '远端拿不到 PR 描述，改以本地 git 为准，并逐条标出来源。'),
  said('m1', 3, 'c', 'Claude Code', '导入侧的 `inheritLayout` 在这一版被打开了。'),
  said('m2', 1, 'a', 'Codex', '先把导入与导出共用的那份模型摸清楚，再判断修复面。'),
  frame('leader', 5, {
    type: 'member.report',
    member: '复核',
    workItemId: 'wi-77ab04',
    status: 'completed',
    summary: [
      '**修复面：三处，互相耦合**',
      '',
      '- 导入侧打开 `inheritLayout` 之后，母版占位符不再被摊平；',
      '- 导出侧仍按摊平后的形状序列化，同一份模型两条路径不一致；',
      '- 两侧共用 `deck-model.ts`，改动必须同批落地。',
    ].join('\n'),
  }),
  said('m3', 1, 'a', 'Codex', '在准备交叉验证的样本。'),
  frame('leader', 6, {
    type: 'member.status',
    member: '勘察',
    workItemId: 'wi-2c1f',
    status: 'failed',
    reason: 'Codex 在第 9 步退出，退出码 1：error: unable to read ~/.codex/auth.json',
  }),
];

function transcriptOf(): TranscriptState {
  return FRAMES.reduce(applyFrame, emptyTranscript());
}

const execution: ExternalExecutionLookup = (instructionId) => {
  const table: Readonly<Record<string, { provider: 'codex' | 'claude'; member: string }>> = {
    m1: { provider: 'claude', member: 'Claude Code' },
    m2: { provider: 'codex', member: '复核' },
    m3: { provider: 'codex', member: '勘察' },
  };
  const row = table[instructionId];
  return row === undefined ? undefined : { ...row, project: PROJECT };
};

function TeamBoardPreview() {
  return (
    <ConfigProvider theme={antdTheme(dark ? 'dark' : 'light')}>
      <TranscriptPane
        transcript={transcriptOf()}
        session={
          {
            sessionId: 'preview',
            workspaceId: 'w',
            phase: 'running',
            pendingRequests: [],
          } as never
        }
        externalExecution={location.search.includes('trail=top') ? undefined : execution}
        board={{ topics: [], entries: [], cursor: {} }}
      />
    </ConfigProvider>
  );
}

const dark = location.search.includes('dark');
if (dark) {
  document.documentElement.dataset.scheme = 'dark';
}
document.body.style.background = 'hsl(var(--background))';
document.body.style.padding = '24px';

const root = document.querySelector('#root');
if (root !== null) {
  createRoot(root).render(<TeamBoardPreview />);
}
