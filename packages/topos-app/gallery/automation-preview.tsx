import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { useState } from 'react';
import { AutomationEditor } from '@topos/plugin-automation/surface/ui/AutomationEditor.js';
import { AutomationPane } from '@topos/plugin-automation/surface/ui/AutomationPane.js';
import {
  emptyAutomationDraft,
  type AutomationDraft,
} from '@topos/plugin-automation/surface/model/automation-draft.js';
import { type SummonCard } from '@topos/ui/features/skill-catalog/model/index.js';
import { antdTheme } from '@/shared/theme/antd-theme';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/ui/markdown.css';
import '@/shared/theme/antd-button.css';
/*
 * **`ui-material.css` 必须引。**
 *
 * 它只由 `src/main.tsx` 引，于是不引它的预览页与夹具**量到的样式与真实应用不一样**。
 * 本会话已经有两个人因此下错结论：一个说"卡片 hover 不变灰"（其实变），一个说
 * "输入框聚焦没有环"（其实有——环来自这份文件里那条 `.ant-input:focus` 的内描边）。
 * 预览页的价值就在于它长得和应用一样，少引一份样式表，它就只是在骗自己。
 */
import '@/shared/theme/ui-material.css';

document.documentElement.dataset.scheme =
  new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';

const WORKSPACES = [
  { id: 'research', name: '研究工作区' },
  { id: 'ops', name: '运维工作区' },
];
const MODELS = [
  {
    id: 'p1',
    channelId: 'c1',
    channelDisplayName: '内置渠道',
    displayName: '默认模型档案',
    remoteModelId: 'claude-opus-5',
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    references: [],
  },
] as const;

/** `?filled=1` 打开的是「编辑一条已有任务」那一档，用来看填满之后的样子。 */
function initialDraft(): AutomationDraft {
  const base = emptyAutomationDraft('Asia/Shanghai');
  if (new URLSearchParams(location.search).get('filled') !== '1') {
    return base;
  }
  return {
    ...base,
    name: '每日构建晨报',
    workspaceId: 'research',
    prompt:
      '# 目标\n汇总昨天失败的构建并给出结论。\n\n# 背景\n面向值班工程师。\n\n# 步骤\n1. 读取昨日构建记录\n2. 按失败原因归类',
    calendarUnit: 'weekly',
    weekday: 1,
  };
}

/*
 * **技能与专家两格得给点东西。**
 *
 * 这两格此前是空表，于是它们在这一页上**永远不弹**——而"弹不出来"正是这一页最该验的
 * 那一类缺陷（模型那一格就是这么漏过去的：编辑页改成浮窗之后面板被弹窗盖住，而这页
 * 从没点开过它）。空表不是"没数据"，是这一页在这两格上等于没有验收能力。
 */
const SKILLS = [
  { kind: 'skill' as const, id: 'research', workspaceId: 'research', summary: '查资料并给结论' },
  { kind: 'skill' as const, id: 'summarize', workspaceId: 'research', summary: '把长文压成要点' },
];

/*
 * **按 `SummonCard` 的真实形状写，不要 `as never` 压过去。**
 *
 * 第一版写的是 `{ id, kind, name, summary }`——那四个键里有两个 `SummonCard` 根本没有，
 * 必填的 `lead` / `members` / `skills` / `source` 一个没给，全靠一个 `as never` 压住类型。
 * 屏幕上的后果是选择器里显示 **`analyst`** 这个裸内部标识加一行空副标题
 * （`summonLinesOf` 取的是 `displayName ?? id`）——而这一页存在的意义就是肉眼验收，
 * 拿一个显示错的夹具去验收等于没验。
 */
const SUMMONS: readonly SummonCard[] = [
  {
    kind: 'expert',
    id: 'analyst',
    lead: 'analyst',
    members: ['analyst'],
    skills: [],
    source: 'package',
    displayName: '分析员',
    profession: '读数、比对、给判断',
  },
];

const EMPTY_PORT = {
  tasks: [],
  runs: [],
  error: '',
  loading: false,
  service: { state: 'running', detail: '后台服务运行正常。' },
};

const SAMPLE_PORT = {
  ...EMPTY_PORT,
  tasks: [
    {
      taskId: 'daily-summary',
      name: '整理每日进展',
      enabled: true,
      timeZone: 'Asia/Shanghai',
      approvedMode: 'read-only',
      workspaceId: 'research',
      trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
      nextRun: { state: 'scheduled', atEpochMs: Date.UTC(2026, 8, 23, 1) },
    },
  ],
  onRunNow: () => undefined,
} as never;

function Preview() {
  const dark = new URLSearchParams(location.search).get('theme') === 'dark';
  const [draft, setDraft] = useState<AutomationDraft>(initialDraft);
  const modal = new URLSearchParams(location.search).get('modal') === '1';
  const sample = new URLSearchParams(location.search).get('sample') === '1';
  return (
    <ConfigProvider theme={antdTheme(dark ? 'dark' : 'light')}>
      <div
        data-scheme={dark ? 'dark' : 'light'}
        style={{
          background: 'hsl(var(--background))',
          color: 'hsl(var(--foreground))',
          minHeight: '100vh',
          padding: '24px',
        }}
      >
        {new URLSearchParams(location.search).get('pane') === '1' ? (
          <AutomationPane
            automation={(sample ? SAMPLE_PORT : EMPTY_PORT) as never}
            keepAwake={{ enabled: false, onChange: async () => undefined }}
          />
        ) : null}
        {/*
         * `?modal=1`：编辑那张表**摆在它真正的容器里**（列表之上的一层浮窗）。
         * 单独摆一张 `AutomationEditor` 量不出高度封顶与滚动归谁——那两件事是弹窗
         * 那一层给的（`automation-pane.module.css` 的 `.editorModal`）。
         */}
        {modal ? (
          <AutomationPane
            automation={
              {
                tasks: [],
                runs: [],
                loading: false,
                service: { state: 'running', detail: '后台服务运行正常。' },
                editing: {
                  draft,
                  existing: false,
                  saved: false,
                  onChange: setDraft,
                  onSubmit: async () => null,
                  onClose: () => undefined,
                },
              } as never
            }
            editor={{
              workspaces: WORKSPACES,
              models: MODELS as never,
              skills: SKILLS,
              summons: SUMMONS,
              onConfigureModel: () => undefined,
              onManageSkills: () => undefined,
            }}
          />
        ) : null}
        {modal || sample ? null : (
          <AutomationEditor
            value={draft}
            workspaces={WORKSPACES}
            models={MODELS as never}
            skills={SKILLS}
            summons={SUMMONS}
            timeZones={['Asia/Shanghai', 'America/Los_Angeles', 'UTC']}
            onChange={setDraft}
            onSubmit={() => undefined}
            onConfigureModel={() => undefined}
            onManageSkills={() => undefined}
            existing={new URLSearchParams(location.search).get('filled') === '1'}
            onCancel={() => undefined}
          />
        )}
      </div>
    </ConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Preview />);
