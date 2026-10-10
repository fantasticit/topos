/**
 * **成员收尾后封存的历史卡**在回放里的样子（C8-6，design §23.23）：真 `TranscriptPane` 画三张封存
 * 描述符卡（抬头、失败原因、过程步骤块、结论），过程步骤由 `@topos/ui` 的 `ProcessSteps` 画——与
 * 插件卡片里实时那条导轨同一个组件。夹具与 C6 S-APP-19 现状基线同一组成员与同一组话（描述符的形状
 * 与所属插件的产出逐字段同构，由该插件与验收包的用例钉住）。
 * `?scheme=dark`；窄窗口直接用 390 视口打开。
 */
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';
import '@/shared/theme/ui-material.css';

import { row } from './fixtures.js';
import { Pane } from './pane.js';
import { displayRows } from './plugin-cards.js';

const params = new URLSearchParams(location.search);
const dark = params.get('scheme') === 'dark' || location.search.includes('dark');
if (dark) {
  document.documentElement.dataset['scheme'] = 'dark';
}
document.body.style.background = 'hsl(var(--background))';
document.body.style.padding = '24px';

const OWNER = '@fixture/roster';
const said = (text: string) => ({ kind: 'text', text });

const ROWS = [
  {
    owner: OWNER,
    local: 'member-history',
    display: {
      title: 'Claude Code',
      icon: 'bot',
      tone: 'violet',
      avatar: { seed: 'Claude Code', iconSeed: 'local-claude-code' },
      tag: '本机 · Claude Code',
      summary: '查清 PR294 的事实面貌：要解决什么问题、改了什么、当前状态',
      state: '已完成',
      status: 'done',
      key: 'Claude Code::wi-1391874d',
      correlation: { key: 'wi-1391874d' },
      surface: 'card',
      initiallyExpanded: true,
      blocks: [
        {
          kind: 'steps',
          steps: [
            said('我先定位 nslide 仓库，再收集 PR294 的事实。'),
            said('远端拿不到 PR 描述，改以本地 git 为准，并逐条标出来源。'),
            said('导入侧的 `inheritLayout` 在这一版被打开了。'),
          ],
        },
      ],
    },
  },
  {
    owner: OWNER,
    local: 'member-history',
    display: {
      title: '复核',
      icon: 'bot',
      tone: 'violet',
      avatar: { seed: '复核', iconSeed: 'local-codex' },
      tag: '本机 · Codex',
      summary: '从代码侧定位 pptx 导入导出问题的根因与修复面',
      state: '已完成',
      status: 'done',
      key: '复核::wi-77ab04',
      correlation: { key: 'wi-77ab04' },
      surface: 'card',
      initiallyExpanded: true,
      blocks: [
        { kind: 'steps', steps: [said('先把导入与导出共用的那份模型摸清楚，再判断修复面。')] },
        {
          kind: 'text',
          format: 'markdown',
          text: '**修复面：三处，互相耦合**\n\n- 导入侧打开 `inheritLayout` 之后，母版占位符不再被摊平；\n- 导出侧仍按摊平后的形状序列化，同一份模型两条路径不一致；\n- 两侧共用 `deck-model.ts`，改动必须同批落地。',
        },
      ],
    },
  },
  {
    owner: OWNER,
    local: 'member-history',
    display: {
      title: '勘察',
      icon: 'bot',
      tone: 'violet',
      avatar: { seed: '勘察', iconSeed: 'local-codex' },
      tag: '本机 · Codex',
      summary: '把两条线索交叉验证一遍',
      state: '失败',
      status: 'failed',
      key: '勘察::wi-2c1f',
      correlation: { key: 'wi-2c1f' },
      surface: 'card',
      initiallyExpanded: true,
      blocks: [
        {
          kind: 'text',
          format: 'callout',
          text: 'Codex 在第 9 步退出，退出码 1：error: unable to read ~/.codex/auth.json',
        },
        { kind: 'steps', steps: [said('在准备交叉验证的样本。')] },
      ],
    },
  },
] as const;

const TRANSCRIPT: readonly GuiRow[] = [
  row('text', {
    id: 'lead-1',
    runId: 'run-preview',
    text: '这件事拆成两条线同时办：一条查事实，一条从代码侧判修复面。',
  }),
  ...displayRows(ROWS),
];

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <ConfigProvider theme={antdTheme(dark ? 'dark' : 'light')}>
      <div data-member-history-preview="">
        <Pane rows={TRANSCRIPT} />
      </div>
    </ConfigProvider>,
  );
}
