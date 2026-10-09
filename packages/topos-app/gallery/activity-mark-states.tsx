/**
 * 活动摘要与卡片标记（design §23.9）**通用化后新增状态**的实现验收夹具：S-APP-07c（未知标记、
 * 混合块、插件停用、长文本）与 S-APP-08b / 08c（插件刚停用、未知状态、无效进度、逐项进度、
 * 多插件交错、跨插件去重、超出上限）。全部是中性合成插件，只渲染真实组件、不连宿主。
 * `?scheme=light|dark`，`?narrow=1` 切 390px；截图由 `render-activity-mark.mjs` 以 `STATES=1` 截取。
 */
import { ConfigProvider } from 'antd';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import type { DockPluginInfo } from '@/features/conversation/ui/activity/ActiveDock.js';
import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';
import { PluginPresenceProvider } from '@/features/conversation/ui/transcript/plugin-card-context.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';

import { Pane } from './pane.js';
import { displayRows } from './plugin-cards.js';

const params = new URLSearchParams(location.search);
const scheme = params.get('scheme') === 'dark' ? 'dark' : 'light';
const narrow = params.get('narrow') === '1';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const SYNC = '@fixture/data-sync';
const STALLED = '@fixture/stalled-sync';
const TASKS = '@fixture/task-list';
const AGENTS = '@fixture/agent-runner';
const IMAGES = '@fixture/image-tool';

const TITLES: Readonly<Record<string, string>> = {
  [SYNC]: '数据同步',
  [STALLED]: '数据同步',
  [TASKS]: '任务清单',
  [AGENTS]: '代理执行',
  [IMAGES]: '图像生成',
};

const LONG =
  '核对三份发布说明中的版本号、发布日期与兼容性声明，并把不一致之处整理成一份差异清单交给评审人';

const CARD_ROWS = displayRows([
  {
    owner: SYNC,
    local: 'card',
    display: {
      title: '同步记录',
      icon: 'list-checks',
      tone: 'teal',
      tag: '数据同步',
      state: '2/4',
      key: 'card:sync',
      blocks: [
        {
          kind: 'items',
          items: [
            { label: '读取上游目录', mark: 'done', state: '已完成' },
            { label: '比对本地副本', mark: 'verifying', state: '校验中' },
            { label: '写入差异报告' },
            { label: '通知订阅者', mark: 'done', state: '已完成' },
          ],
        },
      ],
    },
  },
  {
    owner: STALLED,
    local: 'card',
    display: {
      title: '同步记录',
      icon: 'circle-notch',
      tone: 'teal',
      tag: '数据同步',
      state: '1/3',
      key: 'card:stalled',
      blocks: [
        {
          kind: 'items',
          items: [
            { label: '读取上游目录', mark: 'done', state: '已完成' },
            { label: '比对本地副本', mark: 'running', state: '运行中' },
            { label: '写入差异报告', mark: 'pending', state: '待办' },
          ],
        },
      ],
    },
  },
  {
    owner: TASKS,
    local: 'card',
    display: {
      title: '任务列表',
      icon: 'circle-notch',
      tone: 'green',
      state: '0/3',
      key: 'card:long',
      blocks: [
        {
          kind: 'items',
          items: [
            {
              label: LONG,
              mark: 'running',
              state: '运行中',
              tags: [{ label: '后台作业', tone: 'teal' }],
            },
            {
              label: '复核安装包签名，并确认渠道包与官网包使用同一证书',
              mark: 'blocked',
              state: '受阻',
              tags: [
                { label: '子代理', tone: 'violet' },
                { label: '等待「核对三份发布说明的版本号」', tone: 'amber' },
              ],
              focused: true,
            },
            { label: '整理待确认的变更项', mark: 'pending', state: '待办' },
          ],
        },
      ],
    },
  },
]);

function activity(
  owner: string,
  key: string,
  title: string,
  activity: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  return {
    owner,
    local: 'activity',
    display: {
      title,
      icon: 'list-checks',
      tone: 'green',
      key,
      placement: 'activity',
      activity,
      ...extra,
    },
  };
}

const DOCK_ROWS = displayRows([
  // 执行者徽章（U7 tags）：派给后台作业的工作项在类别词后带一枚。
  activity(TASKS, 'item:job', '夜里跑一遍完整 e2e', {
    kindLabel: '工作项',
    status: 'running',
    statusLabel: '运行中',
    tags: [{ label: '后台作业', tone: 'teal' }],
  }),
  activity(TASKS, 'item:1', '核对三份发布说明的版本号', {
    kindLabel: '工作项',
    status: 'running',
    statusLabel: '运行中',
  }),
  activity(SYNC, 'sync:1', '比对本地副本', {
    kindLabel: '同步任务',
    status: 'running',
    statusLabel: '运行中',
    progress: { done: 12, total: 40 },
  }),
  // 未知状态但给了状态词：中性档；未知状态且无状态词 + 非法进度：不画徽章、整格不出。
  activity(SYNC, 'sync:2', '写入差异报告', {
    kindLabel: '同步任务',
    status: 'verifying',
    statusLabel: '校验中',
  }),
  activity(SYNC, 'sync:3', '通知订阅者', {
    kindLabel: '同步任务',
    status: 'verifying',
    progress: { done: 5, total: 3 },
  }),
  // 跨插件去重：代理执行依赖任务清单（依赖图见下），同关联键只留依赖方那一行。
  activity(
    TASKS,
    'item:2',
    '调研三家供应商的发布节奏',
    { kindLabel: '工作项', status: 'running', statusLabel: '运行中' },
    { correlation: { key: 'w-2' } },
  ),
  activity(
    AGENTS,
    'agent:2',
    '课题研究员',
    {
      kindLabel: '子代理',
      status: 'blocked',
      statusLabel: '受阻',
      progress: { done: 3, total: 7 },
      detail: '等待您批准访问外部目录',
    },
    { correlation: { key: 'w-2' }, avatar: { seed: 'researcher' } },
  ),
  // 互不依赖的两个插件撞同一个关联键：两行都保留。
  activity(
    IMAGES,
    'img:1',
    '生成封面草图',
    { kindLabel: '图像任务', status: 'running', statusLabel: '运行中' },
    { correlation: { key: 'w-9' } },
  ),
  activity(
    SYNC,
    'sync:9',
    '同步封面素材',
    { kindLabel: '同步任务', status: 'pending', statusLabel: '待办' },
    { correlation: { key: 'w-9' } },
  ),
  activity(TASKS, 'item:3', LONG, {
    kindLabel: '跨会话工作项条目',
    status: 'blocked',
    statusLabel: '等待审批中途',
    progress: { done: 128, total: 1024 },
    detail: '需先完成「把不一致之处整理成一份差异清单并交给评审人确认，确认后再进入签名复核」',
  }),
  ...Array.from({ length: 13 }, (_, index) =>
    activity(IMAGES, `img:batch-${String(index)}`, `生成第 ${String(index + 1)} 张配图`, {
      kindLabel: '图像任务',
      status: index === 0 ? 'running' : 'pending',
      statusLabel: index === 0 ? '运行中' : '待办',
    }),
  ),
  activity(STALLED, 'stalled:1', '比对本地副本', {
    kindLabel: '同步任务',
    status: 'running',
    statusLabel: '运行中',
  }),
]);

function infoOf(disabled: ReadonlySet<string>): DockPluginInfo {
  return {
    dock: {
      dependsOn: (dependent, dependency) => dependent === AGENTS && dependency === TASKS,
      disabled: (owner) => disabled.has(owner),
    },
    titleOf: (owner) => TITLES[owner] ?? '插件',
    onManage: () => undefined,
  };
}

function States() {
  // 面板挂上之后才停用：「刚停用」脚注只给本次打开期间见过、随后停用的插件。
  const [disabled, setDisabled] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const timer = window.setTimeout(() => setDisabled(new Set([STALLED])), 50);
    return () => window.clearTimeout(timer);
  }, []);
  const width = narrow ? 358 : 640;
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <div
        style={{
          display: 'flex',
          flexDirection: narrow ? 'column' : 'row',
          gap: 24,
          padding: narrow ? 16 : 24,
          alignItems: 'flex-start',
        }}
      >
        <div data-capture="states-cards" style={{ width, display: 'grid', gap: 12 }}>
          <PluginPresenceProvider disabledOwners={new Set([STALLED])}>
            <Pane rows={CARD_ROWS} />
          </PluginPresenceProvider>
        </div>
        <div
          data-capture="states-dock"
          data-dock-ready={disabled.size > 0 ? 'true' : 'false'}
          style={{
            position: 'relative',
            width: narrow ? 358 : 316,
            height: narrow ? 1300 : 1500,
            ['--dock-height' as string]: '0px',
          }}
        >
          <ActiveDock
            rows={DOCK_ROWS}
            tree={[]}
            plugins={infoOf(disabled)}
            {...(narrow ? { embedded: true } : {})}
          />
        </div>
      </div>
    </ConfigProvider>
  );
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(<States />);
}
