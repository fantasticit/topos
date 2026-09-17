import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { useState } from 'react';
import { AutomationEditor } from '@topos/plugin-automation/surface/ui/AutomationEditor.js';
import { AutomationPane } from '@topos/plugin-automation/surface/ui/AutomationPane.js';
import {
  emptyAutomationDraft,
  type AutomationDraft,
} from '@topos/plugin-automation/surface/model/automation-draft.js';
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

const EMPTY_PORT = {
  tasks: [],
  runs: [],
  loading: false,
  service: { state: 'running', detail: '后台服务运行正常。' },
} as never;

function Preview() {
  const dark = new URLSearchParams(location.search).get('theme') === 'dark';
  const [draft, setDraft] = useState<AutomationDraft>(initialDraft);
  const modal = new URLSearchParams(location.search).get('modal') === '1';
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
            automation={EMPTY_PORT}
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
              skills: [],
              summons: [],
              onConfigureModel: () => undefined,
              onManageSkills: () => undefined,
            }}
          />
        ) : null}
        {modal ? null : (
          <AutomationEditor
            value={draft}
            workspaces={WORKSPACES}
            models={MODELS as never}
            skills={[]}
            summons={[]}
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
