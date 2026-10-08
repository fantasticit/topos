/**
 * 活动摘要与卡片标记（design §23.9，U6 `mark` / U7 `activity`）的**现状基线**夹具。
 *
 * 只渲染真实组件（`TranscriptPane` 里的任务清单卡与子代理卡、`PresentationCard`、
 * `ActiveDock`），不连宿主、不改任何组件。`?scheme=light|dark`；截图由
 * `openspec/changes/topos-unified-plugin-boundary/assets/render-activity-mark.mjs` 截取。
 */
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';
import { PresentationCard } from '@/features/conversation/ui/transcript/PresentationCard.js';
import { presentationOf } from '@/shared/lib/presentation.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import type { WorkItemView } from '@topos/plugin-work/wire';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';

import { row } from './fixtures.js';
import { Pane } from './pane.js';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const TASKS: readonly GuiRow[] = [
  row('task', { id: 'task-1', preview: '梳理发布清单的现有条目', status: 'done' }),
  row('task', {
    id: 'task-2',
    preview: '核对三份发布说明的版本号',
    status: 'in_progress',
    focused: true,
    frozen: false,
  }),
  row('task', {
    id: 'task-3',
    preview: '复核安装包签名',
    status: 'blocked',
    blockedKind: 'awaiting-approval',
    assignee: 'subagent',
    frozen: false,
  }),
  row('task', { id: 'task-4', preview: '整理待确认的变更项', status: 'pending', frozen: false }),
  row('task', { id: 'task-5', preview: '在 Windows 上复跑安装流程', status: 'failed' }),
  row('task', { id: 'task-6', preview: '归档上一版的评审记录', status: 'cancelled' }),
];

const SUBAGENT: readonly GuiRow[] = [
  row('subagent', {
    id: 'subagent-sa-1',
    name: 'researcher',
    preview: '调研三家供应商的发布节奏',
    status: 'running',
    frozen: false,
  }),
];

const GENERIC = presentationOf({
  title: '同步记录',
  icon: 'list-checks',
  tone: 'teal',
  tag: '示例插件',
  state: '2/4',
  blocks: [
    {
      kind: 'items',
      items: [
        { label: '读取上游目录', tone: 'green', state: '已完成' },
        { label: '比对本地副本', tone: 'blue', state: '进行中' },
        { label: '写入差异报告', tone: 'amber', tag: '等待审批', state: '受阻' },
        { label: '通知订阅者', state: '待办' },
      ],
    },
  ],
});

const TREE: readonly WorkItemView[] = [
  { id: '1', title: '梳理发布清单的现有条目', status: 'done', assignee: 'self' },
  { id: '2', title: '核对三份发布说明的版本号', status: 'in_progress', assignee: 'self' },
  {
    id: '3',
    title: '复核安装包签名',
    status: 'blocked',
    assignee: 'self',
    dependsOn: ['2'],
    blocked: { kind: 'awaiting-dependency', ref: '2' },
  },
  {
    id: 'sa-1',
    title: '调研三家供应商的发布节奏',
    status: 'in_progress',
    assignee: 'topos.subagent',
  },
  { id: '5', title: '在 Windows 上复跑安装流程', status: 'failed', assignee: 'self' },
] as unknown as readonly WorkItemView[];

const DOCK_ROWS: readonly GuiRow[] = [
  row('task', { id: 'task-1', preview: '梳理发布清单的现有条目', status: 'done' }),
  row('task', { id: 'task-2', preview: '核对三份发布说明的版本号', status: 'in_progress' }),
  row('task', { id: 'task-3', preview: '复核安装包签名', status: 'blocked' }),
  ...SUBAGENT,
  row('member', {
    id: 'member::阿岚::wi-a1',
    name: '阿岚',
    expert: 'researcher',
    preview: '查清渠道包的签名要求',
    status: 'running',
    frozen: false,
  }),
];

function Baseline() {
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <div style={{ display: 'flex', gap: 24, padding: 24, alignItems: 'flex-start' }}>
        <div data-capture="cards" style={{ width: 640, display: 'grid', gap: 12 }}>
          <Pane rows={[...TASKS, ...SUBAGENT]} />
          {GENERIC === undefined ? null : <PresentationCard view={GENERIC} />}
        </div>
        <div
          data-capture="dock"
          style={{
            position: 'relative',
            width: 316,
            height: 560,
            ['--dock-height' as string]: '0px',
          }}
        >
          <ActiveDock rows={DOCK_ROWS} tree={TREE} />
        </div>
      </div>
    </ConfigProvider>
  );
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(<Baseline />);
}
