/**
 * 活动摘要与卡片标记（design §23.9，U6 `mark` / U7 `activity`）的**迁移后**夹具。
 *
 * 与现状基线（`assets/ux-activity-mark-v1-baseline-*.png`，截自 `ff816ed8b` 的同名基线夹具；
 * 那份夹具随 `TaskListCard` 一起删除）同一份示例数据，只是清单卡与工作项活动行改由通用
 * 描述符渲染。只渲染真实组件（`TranscriptPane`、`PresentationCard`、`ActiveDock`），不连
 * 宿主。`?scheme=light|dark`；截图由
 * `openspec/changes/topos-unified-plugin-boundary/assets/render-activity-mark.mjs` 以
 * `MIGRATED=1` 截取。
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
import { previewAgentRows, previewRows, type PreviewItem } from './plugin-cards.js';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const ITEMS: readonly PreviewItem[] = [
  { id: '1', label: '梳理发布清单的现有条目', mark: 'done', state: '已完成' },
  { id: '2', label: '核对三份发布说明的版本号', mark: 'running', state: '运行中', focused: true },
  {
    id: '3',
    label: '复核安装包签名',
    mark: 'blocked',
    state: '受阻',
    tags: [
      { label: '子代理', tone: 'violet' },
      { label: '等待审批', tone: 'amber' },
    ],
  },
  { id: '4', label: '整理待确认的变更项', mark: 'pending', state: '待办' },
  { id: '5', label: '在 Windows 上复跑安装流程', mark: 'failed', state: '失败' },
  { id: '6', label: '归档上一版的评审记录', mark: 'stopped', state: '已取消' },
];

/** 合成插件派出去的一位执行者（带身份章与活动摘要的键控卡），关联键与工作项活动行相同。 */
const AGENT: readonly GuiRow[] = previewAgentRows([
  {
    key: 'sa-1',
    title: '课题研究员',
    seed: 'researcher',
    summary: '调研三家供应商的发布节奏',
    status: 'running',
    statusLabel: '运行中',
  },
]);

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
        {
          label: '写入差异报告',
          tone: 'amber',
          tags: [{ label: '等待审批', tone: 'amber' }],
          state: '受阻',
        },
        { label: '通知订阅者', state: '待办' },
      ],
    },
  ],
});

/** 过渡期的成员行仍读工作项树（C6 迁走）。 */
const TREE: readonly WorkItemView[] = [
  {
    id: 'wi-a1',
    title: '查清渠道包的签名要求',
    status: 'in_progress',
    assignee: 'topos.team.member',
  },
] as unknown as readonly WorkItemView[];

const DOCK_ROWS: readonly GuiRow[] = [
  ...previewRows({
    activities: [
      {
        id: '1',
        title: '梳理发布清单的现有条目',
        kindLabel: '工作项',
        status: 'done',
        statusLabel: '已完成',
      },
      {
        id: '2',
        title: '核对三份发布说明的版本号',
        kindLabel: '工作项',
        status: 'running',
        statusLabel: '运行中',
      },
      {
        id: '3',
        title: '复核安装包签名',
        kindLabel: '工作项',
        status: 'blocked',
        statusLabel: '受阻',
        detail: '需先完成「核对三份发布说明的版本号」',
      },
      {
        id: 'sa-1',
        title: '调研三家供应商的发布节奏',
        kindLabel: '工作项',
        status: 'running',
        statusLabel: '运行中',
      },
    ],
  }),
  ...AGENT,
  row('member', {
    id: 'member::阿岚::wi-a1',
    name: '阿岚',
    expert: 'researcher',
    preview: '查清渠道包的签名要求',
    status: 'running',
    frozen: false,
  }),
];

const CARD_ROWS: readonly GuiRow[] = [
  ...previewRows({ cards: [{ key: 'run:preview', items: ITEMS }] }),
  ...AGENT,
];

function Migrated() {
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <div style={{ display: 'flex', gap: 24, padding: 24, alignItems: 'flex-start' }}>
        <div data-capture="cards" style={{ width: 640, display: 'grid', gap: 12 }}>
          <Pane rows={CARD_ROWS} />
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
  createRoot(root).render(<Migrated />);
}
